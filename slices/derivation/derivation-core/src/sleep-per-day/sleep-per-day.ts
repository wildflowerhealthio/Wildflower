import {
  Code,
  CodeableConcept,
  narrowFields,
  Period,
  type Quantity,
  WILDFLOWER_CANONICAL_BASE,
  WILDFLOWER_CODE_SYSTEM_BASE,
  withMandatoryId,
} from '@wildflowerhealthio/fhir-r4/data-types'
import { Observation, StoredResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { HealthActivity } from '@wildflowerhealthio/fhir-sync-pebble-core/pkjs'
import { Array as Arr, DateTime, Duration, Option, Order, pipe, Schema } from 'effect'

import type * as Derivation from '../derivation/derivation.ts'
import type * as DerivedObservation from '../derived-observation/derived-observation.ts'

/** A gap between two sleeping spans this long or longer ends one sleep; a shorter one is within it. */
const GAP_BETWEEN_SLEEPS = Duration.hours(1)

/** The least sleeping time of a night; a shorter sleep is a nap. */
const SHORTEST_NIGHT = Duration.hours(3)

const SLEEPING = HealthActivity.ACTIVITY_CODINGS[HealthActivity.HealthActivityType.Sleep]
const RESTFUL = HealthActivity.ACTIVITY_CODINGS[HealthActivity.HealthActivityType.RestfulSleep]

/** Whether a span's value is coded `coding`, in Pebble's HealthService system. */
const isValued =
  (coding: HealthActivity.Coding) =>
  (span: { readonly valueCodeableConcept: CodeableConcept.Type | null }): boolean =>
    (span.valueCodeableConcept?.coding ?? []).some(
      ({ system, code }) => system?.href === coding.system && code === coding.code
    )

const isSleeping = isValued(SLEEPING)
const isRestful = isValued(RESTFUL)

/** Whether an Observation is one of Pebble's activities. */
const isHealthActivity = ({ code }: Pick<Observation.Type, 'code'>): boolean =>
  code.coding.some(
    ({ system, code: activityCode }) =>
      system?.href === HealthActivity.HEALTH_ACTIVITY_CODING.system &&
      activityCode === HealthActivity.HEALTH_ACTIVITY_CODING.code
  )

/**
 * A decoded `Period` narrowed to a `start` and an `end` after it: a span the
 * watch has only begun covers no time, and is no sleep.
 */
const SpanPeriodSchema = narrowFields(Schema.typeSchema(Period.Schema), {
  start: Schema.DateTimeUtcFromSelf,
  end: Schema.DateTimeUtcFromSelf,
}).pipe(
  Schema.filter((period) => DateTime.greaterThan(period.end, period.start), {
    message: () => 'expected the end after the start',
  })
)

const SleepSpanObservationSchema = narrowFields(
  Schema.typeSchema(withMandatoryId(Observation.Schema)),
  { effectivePeriod: SpanPeriodSchema }
).pipe(
  Schema.filter((span) => !Observation.RETRACTED_STATUSES.has(span.status), {
    message: () => 'expected a span that was not withdrawn',
  }),
  Schema.filter(isHealthActivity, { message: () => "expected one of Pebble's activities" }),
  Schema.filter((span) => isSleeping(span) || isRestful(span), {
    message: () => 'expected a sleeping or a restful span',
  }),
  Schema.brand('SleepSpan')
)

/**
 * One span of sleep a watch recorded: a Pebble `HealthActivity` Observation
 * valued `HealthActivitySleep` or `HealthActivityRestfulSleep`, with both ends
 * of its `effectivePeriod`, the end after the start, and not withdrawn.
 */
const SleepSpanSchema: Schema.Schema<
  typeof SleepSpanObservationSchema.Type,
  typeof StoredResourceSchema.Type
> = Schema.compose(Schema.typeSchema(StoredResourceSchema), SleepSpanObservationSchema, {
  strict: false,
})

type SleepSpan = typeof SleepSpanSchema.Type

/** A stretch of time, its end after its start. */
interface Interval {
  readonly start: DateTime.Utc
  readonly end: DateTime.Utc
}

const intervalOf = ({ effectivePeriod }: SleepSpan): Interval => effectivePeriod

const byStart: Order.Order<Interval> = Order.mapInput(DateTime.Order, ({ start }) => start)

/** `intervals` as the fewest that cover the same time: sorted, and none overlapping or touching. */
const mergedIntervalsOf = (intervals: ReadonlyArray<Interval>): ReadonlyArray<Interval> =>
  Arr.sort(intervals, byStart).reduce<ReadonlyArray<Interval>>(
    (merged, interval) =>
      pipe(
        Arr.last(merged),
        Option.filter((last) => DateTime.lessThanOrEqualTo(interval.start, last.end)),
        Option.match({
          onNone: () => [...merged, interval],
          onSome: (last) => [
            ...merged.slice(0, -1),
            { start: last.start, end: DateTime.max(last.end, interval.end) },
          ],
        })
      ),
    []
  )

const lengthOf = ({ start, end }: Interval): Duration.Duration =>
  DateTime.distanceDuration(start, end)

const totalOf = (durations: ReadonlyArray<Duration.Duration>): Duration.Duration =>
  Arr.reduce(durations, Duration.zero, Duration.sum)

/** The time `intervals` cover, overlaps counted once. */
const timeCovered = (intervals: ReadonlyArray<Interval>): Duration.Duration =>
  totalOf(mergedIntervalsOf(intervals).map(lengthOf))

/** The time both `left` and `right` cover. */
const timeCoveredByBoth = (
  left: ReadonlyArray<Interval>,
  right: ReadonlyArray<Interval>
): Duration.Duration =>
  timeCovered(
    Arr.flatMap(mergedIntervalsOf(left), (inLeft) =>
      Arr.filterMap(mergedIntervalsOf(right), (inRight) =>
        Option.liftPredicate(
          {
            start: DateTime.max(inLeft.start, inRight.start),
            end: DateTime.min(inLeft.end, inRight.end),
          },
          ({ start, end }) => DateTime.lessThan(start, end)
        )
      )
    )
  )

/** A sleep: sleeping spans with less than {@link GAP_BETWEEN_SLEEPS} between them, taken as one. */
interface Sleep extends Interval {
  readonly spans: Arr.NonEmptyReadonlyArray<SleepSpan>
}

/** The sleeping time of `sleep`: what its spans cover, not the gaps between them. */
const sleepingTimeOf = (sleep: Sleep): Duration.Duration => timeCovered(sleep.spans.map(intervalOf))

/** The sleeps `sleepingSpans` make, earliest first. */
const sleepsOf = (sleepingSpans: ReadonlyArray<SleepSpan>): ReadonlyArray<Sleep> =>
  Arr.sort(sleepingSpans, Order.mapInput(byStart, intervalOf)).reduce<ReadonlyArray<Sleep>>(
    (sleeps, span) =>
      pipe(
        Arr.last(sleeps),
        Option.filter((sleep) =>
          Duration.lessThan(
            DateTime.distanceDuration(
              sleep.end,
              DateTime.max(sleep.end, span.effectivePeriod.start)
            ),
            GAP_BETWEEN_SLEEPS
          )
        ),
        Option.match({
          onNone: () => [
            ...sleeps,
            { start: span.effectivePeriod.start, end: span.effectivePeriod.end, spans: [span] },
          ],
          onSome: (sleep) => [
            ...sleeps.slice(0, -1),
            {
              start: sleep.start,
              end: DateTime.max(sleep.end, span.effectivePeriod.end),
              spans: Arr.append(sleep.spans, span),
            },
          ],
        })
      ),
    []
  )

/** The local date `instant` falls on in `zone`: `2026-12-26`. */
const dayOf =
  (zone: DateTime.TimeZone) =>
  (instant: DateTime.Utc): string =>
    DateTime.formatIsoDate(DateTime.setZone(instant, zone))

/** Longest sleeping time first; of two as long, the later ending, then the later starting. */
const longestFirst: Order.Order<Sleep> = Order.combine(
  Order.reverse(Order.mapInput(Duration.Order, sleepingTimeOf)),
  Order.reverse(
    Order.combine(
      Order.mapInput(DateTime.Order, ({ end }: Sleep) => end),
      byStart
    )
  )
)

/** The night of a day, from the sleeps ending on it: the longest, if it is {@link SHORTEST_NIGHT} or more. */
const nightOf = (sleepsEndingOnDay: ReadonlyArray<Sleep>): Option.Option<Sleep> =>
  pipe(
    Arr.head(Arr.sort(sleepsEndingOnDay, longestFirst)),
    Option.filter((sleep) => Duration.greaterThanOrEqualTo(sleepingTimeOf(sleep), SHORTEST_NIGHT))
  )

/** The naps of a day: every sleep ending on it but its night. */
const napsOf = (
  sleepsEndingOnDay: ReadonlyArray<Sleep>,
  night: Option.Option<Sleep>
): ReadonlyArray<Sleep> =>
  sleepsEndingOnDay.filter((sleep) => !Option.exists(night, (theNight) => theNight === sleep))

/** The restful time within `night`, as the Pebble calls it, and the restful spans it is from. */
const restfulWithin = (
  night: Sleep,
  restfulSpans: ReadonlyArray<SleepSpan>
): { readonly restfulTime: Duration.Duration; readonly spans: ReadonlyArray<SleepSpan> } => {
  const sleepingIntervals = night.spans.map(intervalOf)
  const spans = restfulSpans.filter((span) =>
    Duration.greaterThan(timeCoveredByBoth(sleepingIntervals, [intervalOf(span)]), Duration.zero)
  )
  return { restfulTime: timeCoveredByBoth(sleepingIntervals, spans.map(intervalOf)), spans }
}

/** A code with its display, as a statement's `code` carries it. */
interface NamedCode {
  readonly system: string
  readonly code: string
  readonly display: string
}

/** Wildflower's codes for the sleep of a day. */
const SLEEP_PER_DAY_SYSTEM = `${WILDFLOWER_CODE_SYSTEM_BASE}/sleep-per-day`

const NIGHT_SLEEP: NamedCode = {
  system: SLEEP_PER_DAY_SYSTEM,
  code: 'night-sleep',
  display: "Night's sleep",
}
const NIGHT_RESTFUL_SLEEP: NamedCode = {
  system: SLEEP_PER_DAY_SYSTEM,
  code: 'night-restful-sleep',
  display: "Night's restful sleep",
}
const DAYTIME_SLEEP: NamedCode = {
  system: SLEEP_PER_DAY_SYSTEM,
  code: 'daytime-sleep',
  display: 'Daytime sleep',
}
const NAPS: NamedCode = { system: SLEEP_PER_DAY_SYSTEM, code: 'naps', display: 'Naps' }

/** LOINC's Sleep duration, which a night's sleep also carries. */
const LOINC_SLEEP_DURATION: NamedCode = {
  system: 'http://loinc.org',
  code: '93832-4',
  display: 'Sleep duration',
}

const conceptOf = (
  codings: Arr.NonEmptyReadonlyArray<NamedCode>,
  text: string
): CodeableConcept.Type => Schema.decodeSync(CodeableConcept.Schema)({ coding: [...codings], text })

/** `duration` as a decimal number of hours, to the hundredth. */
const hoursOf = (duration: Duration.Duration): Quantity.Type => ({
  id: null,
  extension: [],
  value: Math.round(Duration.toMillis(duration) / 36_000) / 100,
  unit: 'h',
  system: 'http://unitsofmeasure.org',
  code: Code.make('h'),
  comparator: null,
})

const effectivePeriodOf = (interval: Interval): typeof Period.Schema.Type => ({
  id: null,
  extension: [],
  start: interval.start,
  end: interval.end,
})

/** What one sleep statement says beside its value: under `code`, an activity, over `interval`. */
const observedOf = (
  code: CodeableConcept.Type,
  interval: Interval
): Pick<Observation.Type, 'category' | 'code' | 'effectivePeriod'> => ({
  category: [Observation.ACTIVITY_CATEGORY],
  code,
  effectivePeriod: effectivePeriodOf(interval),
})

/** The time from the first of `sleeps`' start to the last one's end. */
const spanOf = (sleeps: Arr.NonEmptyReadonlyArray<Sleep>): Interval => ({
  start: Arr.min(
    Arr.map(sleeps, ({ start }) => start),
    DateTime.Order
  ),
  end: Arr.max(
    Arr.map(sleeps, ({ end }) => end),
    DateTime.Order
  ),
})

/** What the night ending on `day` says: its sleeping time, and its restful time. */
const nightStatementsOf = (
  day: string,
  night: Sleep,
  restfulSpans: ReadonlyArray<SleepSpan>
): ReadonlyArray<DerivedObservation.Statement> => {
  const restful = restfulWithin(night, restfulSpans)
  return [
    {
      key: [day, NIGHT_SLEEP.code],
      sources: night.spans,
      observed: {
        ...observedOf(conceptOf([LOINC_SLEEP_DURATION, NIGHT_SLEEP], NIGHT_SLEEP.display), night),
        valueQuantity: hoursOf(sleepingTimeOf(night)),
        valueInteger: null,
      },
    },
    {
      key: [day, NIGHT_RESTFUL_SLEEP.code],
      sources: Arr.appendAll(night.spans, restful.spans),
      observed: {
        ...observedOf(
          conceptOf([NIGHT_RESTFUL_SLEEP, RESTFUL], NIGHT_RESTFUL_SLEEP.display),
          night
        ),
        valueQuantity: hoursOf(restful.restfulTime),
        valueInteger: null,
      },
    },
  ]
}

/** What the naps ending on `day` say: their sleeping time together, and how many there were. */
const napStatementsOf = (
  day: string,
  naps: Arr.NonEmptyReadonlyArray<Sleep>
): ReadonlyArray<DerivedObservation.Statement> => {
  const sources = Arr.flatMap(naps, ({ spans }) => spans)
  return [
    {
      key: [day, DAYTIME_SLEEP.code],
      sources,
      observed: {
        ...observedOf(conceptOf([DAYTIME_SLEEP], DAYTIME_SLEEP.display), spanOf(naps)),
        valueQuantity: hoursOf(totalOf(naps.map(sleepingTimeOf))),
        valueInteger: null,
      },
    },
    {
      key: [day, NAPS.code],
      sources,
      observed: {
        ...observedOf(conceptOf([NAPS], NAPS.display), spanOf(naps)),
        valueQuantity: null,
        valueInteger: naps.length,
      },
    },
  ]
}

/** What the sleep of `day` says: up to four statements, each only when there is something to say. */
const statementsOfDay = (
  day: string,
  sleepsEndingOnDay: ReadonlyArray<Sleep>,
  restfulSpans: ReadonlyArray<SleepSpan>
): ReadonlyArray<DerivedObservation.Statement> => {
  const night = nightOf(sleepsEndingOnDay)
  const naps = napsOf(sleepsEndingOnDay, night)
  return [
    ...Option.match(night, {
      onNone: (): ReadonlyArray<DerivedObservation.Statement> => [],
      onSome: (theNight) => nightStatementsOf(day, theNight, restfulSpans),
    }),
    ...(Arr.isNonEmptyReadonlyArray(naps) ? napStatementsOf(day, naps) : []),
  ]
}

/**
 * How a person slept, day by day, from the sleep spans a Pebble records: for
 * each day a sleep ends on, the night's sleep, the night's restful sleep, the
 * daytime sleep and the count of naps, each its own Observation.
 *
 * @remarks
 * The rules, each of which could change without the others, each in one
 * function:
 *
 * - **A sleep** ({@link sleepsOf}) is the sleeping spans with less than
 *   {@link GAP_BETWEEN_SLEEPS} between them, taken as one. Its sleeping time
 *   is what its spans cover, overlaps counted once ({@link timeCovered}).
 * - **Which day** ({@link dayOf}): a sleep belongs to the day it ends on, in
 *   the context's zone: last night's sleep is today's.
 * - **The night** ({@link nightOf}) of a day is the longest sleep ending on
 *   it, if it is {@link SHORTEST_NIGHT} or more. A day can have no night: the
 *   watch was off.
 * - **A nap** ({@link napsOf}) is any other sleep ending on the day.
 * - **Restful** ({@link restfulWithin}): the time the restful spans cover
 *   within the night's sleeping spans, so never more than the night's sleep.
 *
 * Each value is made only when there is something to say: no night, no
 * night's sleep and no restful sleep; no naps, no daytime sleep and no count.
 */
const derive = (
  spans: ReadonlyArray<SleepSpan>,
  context: Derivation.Context
): ReadonlyArray<DerivedObservation.Statement> => {
  const restfulSpans = Arr.sort(spans.filter(isRestful), Order.mapInput(byStart, intervalOf))
  const sleepsByDay = Arr.groupBy(sleepsOf(spans.filter(isSleeping)), ({ end }) =>
    dayOf(context.zone)(end)
  )
  return Arr.sort(
    Object.entries(sleepsByDay),
    Order.mapInput(Order.string, ([day]: readonly [string, unknown]) => day)
  ).flatMap(([day, sleepsEndingOnDay]) => statementsOfDay(day, sleepsEndingOnDay, restfulSpans))
}

const derivation: Derivation.Type<SleepSpan> = {
  canonical: new URL(`${WILDFLOWER_CANONICAL_BASE}/derivation/sleep-per-day`),
  version: '1',
  title: 'Sleep each day',
  sourceQueries: [
    {
      resourceType: 'Observation',
      parameters: {
        code: `${HealthActivity.HEALTH_ACTIVITY_CODING.system}|${HealthActivity.HEALTH_ACTIVITY_CODING.code}`,
        'value-concept': [SLEEPING, RESTFUL]
          .map(({ system, code }) => `${system}|${code}`)
          .join(','),
      },
    },
  ],
  derivedCodes: [NIGHT_SLEEP, NIGHT_RESTFUL_SLEEP, DAYTIME_SLEEP, NAPS],
  SourceSchema: SleepSpanSchema,
  derive,
}

export {
  dayOf,
  derivation,
  GAP_BETWEEN_SLEEPS,
  isRestful,
  isSleeping,
  nightOf,
  napsOf,
  restfulWithin,
  SHORTEST_NIGHT,
  SleepSpanSchema,
  sleepsOf,
  timeCovered,
}
export type { Interval, Sleep, SleepSpan }
