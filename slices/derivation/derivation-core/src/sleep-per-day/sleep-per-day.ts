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
import {
  type FhirResourceWithId,
  Observation,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import { HealthActivity } from '@wildflowerhealthio/fhir-sync-pebble-core/pkjs'
import { Array as Arr, DateTime, Duration, Match, Option, Order, pipe, Schema } from 'effect'

import type * as Derivation from '../derivation/derivation.ts'
import type * as DerivedObservation from '../derived-observation/derived-observation.ts'
import * as SleepWindow from './sleep-window.ts'

/**
 * Sleeping time in a daytime window less than this apart is one stretch of
 * sleep, one nap; this long apart or more, two.
 */
const GAP_BETWEEN_SLEEPS = Duration.hours(1)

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
 * Whether an Observation is a span the rule reads: one of Pebble's
 * activities, sleeping or restful, and not withdrawn. A walk, a run or a
 * retracted span is no source.
 */
const isReadSpan = (
  observation: Pick<Observation.Type, 'code' | 'status' | 'valueCodeableConcept'>
): boolean =>
  !Observation.RETRACTED_STATUSES.has(observation.status) &&
  isHealthActivity(observation) &&
  (isSleeping(observation) || isRestful(observation))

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
  Schema.filter(isReadSpan, {
    message: () => "expected a sleeping or a restful span of Pebble's, not withdrawn",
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

/** Whether a resource found is a span the rule reads, decoded or not. */
const reads = (found: FhirResourceWithId): boolean =>
  found.resourceType === 'Observation' && isReadSpan(found)

const byStart: Order.Order<SleepWindow.Interval> = Order.mapInput(
  DateTime.Order,
  ({ start }: SleepWindow.Interval) => start
)

/**
 * Earliest start first; of two starting together (the same span from a
 * re-paired watch), by id, so the order spans are found in changes nothing.
 */
const earliestFirst: Order.Order<SleepSpan> = Order.combine(
  Order.mapInput(byStart, ({ effectivePeriod }: SleepSpan) => effectivePeriod),
  Order.mapInput(Order.string, ({ id }: SleepSpan) => id)
)

/**
 * `intervals` as runs, earliest first: each joined to the run before it when
 * the gap from that run's end to its start (none, when it starts before the
 * run ends) `isWithinRun`, and starting a run of its own otherwise.
 */
const runsJoinedWhen =
  (isWithinRun: (gap: Duration.Duration) => boolean) =>
  (intervals: ReadonlyArray<SleepWindow.Interval>): ReadonlyArray<SleepWindow.Interval> =>
    Arr.sort(intervals, byStart).reduce<ReadonlyArray<SleepWindow.Interval>>(
      (runs, { start, end }) =>
        pipe(
          Arr.last(runs),
          Option.filter((run) =>
            isWithinRun(DateTime.distanceDuration(run.end, DateTime.max(run.end, start)))
          ),
          Option.match({
            onNone: () => [...runs, { start, end }],
            onSome: (run) => [
              ...runs.slice(0, -1),
              { start: run.start, end: DateTime.max(run.end, end) },
            ],
          })
        ),
      []
    )

/** `intervals` as the fewest that cover the same time: earliest first, none overlapping or touching. */
const mergedIntervalsOf = runsJoinedWhen(Duration.equals(Duration.zero))

/**
 * `intervals` as stretches of sleep, earliest first: those less than
 * {@link GAP_BETWEEN_SLEEPS} apart taken as one.
 */
const stretchesOf = runsJoinedWhen((gap) => Duration.lessThan(gap, GAP_BETWEEN_SLEEPS))

const lengthOf = ({ start, end }: SleepWindow.Interval): Duration.Duration =>
  DateTime.distanceDuration(start, end)

/** The time `intervals` cover, overlaps counted once. */
const timeCoveredBy = (intervals: ReadonlyArray<SleepWindow.Interval>): Duration.Duration =>
  Arr.reduce(mergedIntervalsOf(intervals).map(lengthOf), Duration.zero, Duration.sum)

/** The time both `left` and `right` cover. */
const timeCoveredByBoth = (
  left: ReadonlyArray<SleepWindow.Interval>,
  right: ReadonlyArray<SleepWindow.Interval>
): Duration.Duration =>
  timeCoveredBy(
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

/** Wildflower's codes for the sleep of a day. */
const SLEEP_PER_DAY_SYSTEM = `${WILDFLOWER_CODE_SYSTEM_BASE}/sleep-per-day`

const NIGHT_SLEEP: Derivation.DerivedCode = {
  system: SLEEP_PER_DAY_SYSTEM,
  code: 'night-sleep',
  display: "Night's sleep",
}
const NIGHT_RESTFUL_SLEEP: Derivation.DerivedCode = {
  system: SLEEP_PER_DAY_SYSTEM,
  code: 'night-restful-sleep',
  display: "Night's restful sleep",
}
const DAYTIME_SLEEP: Derivation.DerivedCode = {
  system: SLEEP_PER_DAY_SYSTEM,
  code: 'daytime-sleep',
  display: 'Daytime sleep',
}
const NAPS: Derivation.DerivedCode = { system: SLEEP_PER_DAY_SYSTEM, code: 'naps', display: 'Naps' }

const DERIVED_CODES: Arr.NonEmptyReadonlyArray<Derivation.DerivedCode> = [
  NIGHT_SLEEP,
  NIGHT_RESTFUL_SLEEP,
  DAYTIME_SLEEP,
  NAPS,
]

/** LOINC's Sleep duration, which a night's sleep also carries. */
const LOINC_SLEEP_DURATION: Derivation.DerivedCode = {
  system: 'http://loinc.org',
  code: '93832-4',
  display: 'Sleep duration',
}

const conceptOf = (
  codings: Arr.NonEmptyReadonlyArray<Derivation.DerivedCode>,
  text: string
): CodeableConcept.Type => Schema.decodeSync(CodeableConcept.Schema)({ coding: [...codings], text })

const NIGHT_SLEEP_CONCEPT = conceptOf([LOINC_SLEEP_DURATION, NIGHT_SLEEP], NIGHT_SLEEP.display)
const NIGHT_RESTFUL_SLEEP_CONCEPT = conceptOf(
  [NIGHT_RESTFUL_SLEEP, RESTFUL],
  NIGHT_RESTFUL_SLEEP.display
)
const DAYTIME_SLEEP_CONCEPT = conceptOf([DAYTIME_SLEEP], DAYTIME_SLEEP.display)
const NAPS_CONCEPT = conceptOf([NAPS], NAPS.display)

/** `duration` as a decimal number of hours, to the hundredth. */
/** `duration` in hundredths of an hour, rounded: what a value says of it. */
const hundredthsOfAnHourIn = (duration: Duration.Duration): number =>
  Math.round(Duration.toMillis(duration) / 36_000)

const hoursOf = (duration: Duration.Duration): Quantity.Type => ({
  id: null,
  extension: [],
  value: hundredthsOfAnHourIn(duration) / 100,
  unit: 'h',
  system: 'http://unitsofmeasure.org',
  code: Code.make('h'),
  comparator: null,
})

const effectivePeriodOf = (interval: SleepWindow.Interval): typeof Period.Schema.Type => ({
  id: null,
  extension: [],
  start: interval.start,
  end: interval.end,
})

/** What one sleep statement says beside its value: under `code`, an activity, over `interval`. */
const observedOf = (
  code: CodeableConcept.Type,
  interval: SleepWindow.Interval
): Pick<Observation.Type, 'category' | 'code' | 'effectivePeriod'> => ({
  category: [Observation.ACTIVITY_CATEGORY],
  code,
  effectivePeriod: effectivePeriodOf(interval),
})

/** The time from the first of `parts`' starts to the last of their ends. */
const firstToLastOf = (
  parts: Arr.NonEmptyReadonlyArray<SpanWithinWindow>
): SleepWindow.Interval => ({
  start: Arr.min(
    Arr.map(parts, ({ within }) => within.start),
    DateTime.Order
  ),
  end: Arr.max(
    Arr.map(parts, ({ within }) => within.end),
    DateTime.Order
  ),
})

/** What of one span lies within one window. */
interface SpanWithinWindow extends SleepWindow.WithinWindow {
  readonly span: SleepSpan
}

/** What of the spans lies within one window, sleeping and restful apart, each earliest first. */
interface WindowContents {
  readonly window: SleepWindow.Type
  /** At least one: a window with no sleeping time in it says nothing. */
  readonly sleeping: Arr.NonEmptyReadonlyArray<SpanWithinWindow>
  readonly restful: ReadonlyArray<SpanWithinWindow>
}

/** What a night window's spans say: its sleeping time, and the restful time within it. */
const nightStatementsOf = ({
  window,
  sleeping,
  restful,
}: WindowContents): ReadonlyArray<DerivedObservation.Statement> => {
  const sleepingTime = mergedIntervalsOf(sleeping.map(({ within }) => within))
  const restfulInSleep = restful.filter(({ within }) =>
    Duration.greaterThan(timeCoveredByBoth(sleepingTime, [within]), Duration.zero)
  )
  const sleepingSpans = Arr.map(sleeping, ({ span }) => span)
  return [
    {
      key: [window.day, NIGHT_SLEEP.code],
      sources: sleepingSpans,
      observed: {
        ...observedOf(NIGHT_SLEEP_CONCEPT, firstToLastOf(sleeping)),
        valueQuantity: hoursOf(timeCoveredBy(sleepingTime)),
        valueInteger: null,
      },
    },
    {
      key: [window.day, NIGHT_RESTFUL_SLEEP.code],
      sources: Arr.appendAll(
        sleepingSpans,
        restfulInSleep.map(({ span }) => span)
      ),
      observed: {
        ...observedOf(NIGHT_RESTFUL_SLEEP_CONCEPT, firstToLastOf(sleeping)),
        valueQuantity: hoursOf(
          timeCoveredByBoth(
            sleepingTime,
            restfulInSleep.map(({ within }) => within)
          )
        ),
        valueInteger: null,
      },
    },
  ]
}

/** What a daytime window's spans say: its sleeping time, and how many stretches of sleep it holds. */
const daytimeStatementsOf = ({
  window,
  sleeping,
}: WindowContents): ReadonlyArray<DerivedObservation.Statement> => {
  const sleepingTime = sleeping.map(({ within }) => within)
  const sources = Arr.map(sleeping, ({ span }) => span)
  return [
    {
      key: [window.day, DAYTIME_SLEEP.code],
      sources,
      observed: {
        ...observedOf(DAYTIME_SLEEP_CONCEPT, firstToLastOf(sleeping)),
        valueQuantity: hoursOf(timeCoveredBy(sleepingTime)),
        valueInteger: null,
      },
    },
    {
      key: [window.day, NAPS.code],
      sources,
      observed: {
        ...observedOf(NAPS_CONCEPT, firstToLastOf(sleeping)),
        valueQuantity: null,
        valueInteger: stretchesOf(sleepingTime).filter(isNapIn(window)).length,
      },
    },
  ]
}

/**
 * Whether a stretch of sleep in a daytime `window` is a nap: it touches
 * neither edge. One that begins at the window's start ran on from the night,
 * and one that ends at its end runs into the next night: daytime sleep, but
 * no nap.
 */
const isNapIn =
  (window: SleepWindow.Type) =>
  (stretch: SleepWindow.Interval): boolean =>
    DateTime.greaterThan(stretch.start, window.start) && DateTime.lessThan(stretch.end, window.end)

/** What one window's spans say, by which part of the day it is. */
const windowStatementsOf = (
  contents: WindowContents
): ReadonlyArray<DerivedObservation.Statement> =>
  Match.value(contents.window.part).pipe(
    Match.when('night', () => nightStatementsOf(contents)),
    Match.when('daytime', () => daytimeStatementsOf(contents)),
    Match.exhaustive
  )

/**
 * The spans within one window, as its contents; none when its sleeping time
 * rounds to no hundredth of an hour: a value of nothing is not made.
 */
const windowContentsOf = (
  parts: Arr.NonEmptyReadonlyArray<SpanWithinWindow>
): Option.Option<WindowContents> => {
  const sleeping = parts.filter(({ span }) => isSleeping(span))
  return Arr.isNonEmptyReadonlyArray(sleeping) &&
    hundredthsOfAnHourIn(timeCoveredBy(sleeping.map(({ within }) => within))) > 0
    ? Option.some({
        window: Arr.headNonEmpty(parts).window,
        sleeping,
        restful: parts.filter(({ span }) => isRestful(span)),
      })
    : Option.none()
}

/**
 * How a person slept, day by day, from the sleep spans a Pebble records: for
 * each day, the night's sleep, the night's restful sleep, the daytime sleep
 * and the count of naps, each its own Observation.
 *
 * @remarks
 * Days and clock times are the context's zone's wall clock. A day `D` has two
 * windows ({@link SleepWindow.containing}): its night, from 20:00 on the day
 * before to 12:00 on `D`, and its daytime, from 12:00 to 20:00 on `D`. Every
 * instant is in exactly one window, and a span that crosses an edge counts
 * in each window for the part of it within that window.
 *
 * - **Night's sleep** is the time the sleeping spans cover within `D`'s night
 *   window, overlaps counted once.
 * - **Night's restful sleep** is the time the restful spans cover within that
 *   sleeping time, so never more than the night's sleep. It is made whenever
 *   the night's sleep is, 0 included. Its sources are the night's sleeping
 *   spans, which say which night it is of, and the restful spans that share
 *   time with them in the window.
 * - **Daytime sleep** is the time the sleeping spans cover within `D`'s
 *   daytime window.
 * - **Naps** is how many stretches of sleep are in the daytime window that
 *   touch neither of its edges, spans less than {@link GAP_BETWEEN_SLEEPS}
 *   apart taken as one stretch. A stretch that begins at 12:00, run on from
 *   the night, or ends at 20:00, running into the next night, is daytime
 *   sleep but no nap. It is made whenever the daytime sleep is, 0 included,
 *   from the same spans.
 *
 * A window's values are made only when its sleeping time is at least a
 * hundredth of an hour once rounded: no data is not zero, and a ten-second
 * sleep is not a night. With no night's sleep there is no restful sleep;
 * with no daytime sleep, no naps. A value's period runs from the first
 * sleeping instant in its window to the last, and its sources are the spans
 * that share time with its window and count in it. Hours are decimal, to the
 * hundredth; durations are real elapsed time, so the night across a change
 * of the clocks is 15 or 17 hours long in New York.
 */
const derive = (
  spans: ReadonlyArray<SleepSpan>,
  context: Derivation.Context
): ReadonlyArray<DerivedObservation.Statement> => {
  const splitAtWindows = SleepWindow.split(context.zone)
  const partsWithinWindows = Arr.sort(spans, earliestFirst).flatMap((span) =>
    splitAtWindows(span.effectivePeriod).map((part): SpanWithinWindow => ({ ...part, span }))
  )
  return pipe(
    Object.values(Arr.groupBy(partsWithinWindows, ({ window }) => `${window.day}/${window.part}`)),
    Arr.sortWith(
      (parts: Arr.NonEmptyReadonlyArray<SpanWithinWindow>) => Arr.headNonEmpty(parts).window.start,
      DateTime.Order
    ),
    Arr.filterMap(windowContentsOf),
    Arr.flatMap(windowStatementsOf)
  )
}

/** Whether a resource found is an Observation under one of the rule's codes: a value it made, or one stored under them. */
const isUnderDerivedCode = (resource: FhirResourceWithId): boolean =>
  resource.resourceType === 'Observation' &&
  resource.code.coding.some((coding) =>
    DERIVED_CODES.some(
      ({ system, code }) => coding.system?.href === new URL(system).href && coding.code === code
    )
  )

/** When a resource found says it starts, and when it ends if that is after its start. */
const startAndEndOf = (
  resource: FhirResourceWithId
): Option.Option<{ readonly start: DateTime.Utc; readonly end: Option.Option<DateTime.Utc> }> =>
  pipe(
    resource.resourceType === 'Observation'
      ? Option.fromNullable(resource.effectivePeriod)
      : Option.none(),
    Option.flatMap(({ start, end }: typeof Period.Schema.Type) =>
      Option.map(Option.fromNullable(start), (from) => ({
        start: from,
        end: Option.filter(Option.fromNullable(end), (to) => DateTime.greaterThan(to, from)),
      }))
    )
  )

/**
 * Whether a span's time in `window` counts toward a value: a sleeping span's
 * in every window, a restful span's in a night window alone.
 */
const isCountedIn = (span: FhirResourceWithId, window: SleepWindow.Type): boolean =>
  window.part === 'night' || (span.resourceType === 'Observation' && isSleeping(span))

/**
 * Every day a resource counts toward in `zone`, earliest first: by
 * {@link SleepWindow.containing}, as {@link derive} counts it.
 *
 * - A value the rule made, or one stored under its codes: the day of the
 *   window its period starts in, its own day.
 * - A span the rule reads, decoded or not: the day of every window its
 *   period shares time with and counts in, two when a sleeping span crosses
 *   12:00 or 20:00; a restful span counts in night windows alone. With no
 *   end after its start, the day of the window its start is in.
 * - Anything else: no day.
 *
 * A resource's days are told from it alone, so a span can be on a day where
 * it is no value's source: a restful span in a night window whose sleeping
 * time it shares none of, and a span in a window whose sleeping time rounds
 * to no hundredth of an hour, so that the window makes no value.
 */
const daysOf = (
  zone: DateTime.TimeZone
): ((resource: FhirResourceWithId) => ReadonlyArray<string>) => {
  const windowContaining = SleepWindow.containing(zone)
  const splitAtWindows = SleepWindow.split(zone)
  const dayStarted = ({ start }: { readonly start: DateTime.Utc }): ReadonlyArray<string> => [
    windowContaining(start).day,
  ]
  const daysCountedIn =
    (span: FhirResourceWithId) =>
    ({
      start,
      end,
    }: {
      readonly start: DateTime.Utc
      readonly end: Option.Option<DateTime.Utc>
    }): ReadonlyArray<string> =>
      pipe(
        end,
        Option.map((to) =>
          Arr.dedupe(
            splitAtWindows({ start, end: to })
              .filter(({ window }) => isCountedIn(span, window))
              .map(({ window }) => window.day)
          )
        ),
        Option.getOrElse(() => dayStarted({ start }))
      )
  return (resource) =>
    Match.value(resource).pipe(
      Match.when(isUnderDerivedCode, (value) =>
        pipe(
          startAndEndOf(value),
          Option.map(dayStarted),
          Option.getOrElse(() => [])
        )
      ),
      Match.when(reads, (span) =>
        pipe(
          startAndEndOf(span),
          Option.map(daysCountedIn(span)),
          Option.getOrElse(() => [])
        )
      ),
      Match.orElse(() => [])
    )
}

const derivation: Derivation.Type<SleepSpan> = {
  canonical: new URL(`${WILDFLOWER_CANONICAL_BASE}/derivation/sleep-per-day`),
  version: '1',
  title: 'Sleep each day',
  sourceNoun: { singular: 'sleep span from the watch', plural: 'sleep spans from the watch' },
  sourceQueries: [
    {
      resourceType: 'Observation',
      parameters: {
        code: `${HealthActivity.HEALTH_ACTIVITY_CODING.system}|${HealthActivity.HEALTH_ACTIVITY_CODING.code}`,
      },
    },
  ],
  derivedCodes: DERIVED_CODES,
  reads,
  SourceSchema: SleepSpanSchema,
  derive,
  daysOf,
}

export { derivation, GAP_BETWEEN_SLEEPS, SleepSpanSchema }
export type { SleepSpan }
