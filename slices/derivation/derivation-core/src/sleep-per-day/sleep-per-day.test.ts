import { literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, DateTime, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { Derivation, DerivedObservation, SleepPerDay, SleepWindow } from '../index.ts'
import {
  OTHER_PATIENT_ID,
  PATIENT_ID,
  secondsAt,
  type SpanFields,
  sleepSpansOf,
  spanFieldsArb,
  foundOf,
  storedSpanOf,
  storedUnendedSpanOf,
} from '../sleep-spans.test-helpers.ts'

const RUNS = numRunsFor({ base: 100 })

const CONTEXT = Derivation.contextFor(PATIENT_ID)

const span = (activity: SpanFields['activity'], start: string, end: string): SpanFields => ({
  activity,
  startSeconds: secondsAt(start),
  endSeconds: secondsAt(end),
  versionId: '1',
  watchToken: 'first-watch',
  status: 'final',
})

const statementsOf = (
  spans: ReadonlyArray<SpanFields>
): ReadonlyArray<DerivedObservation.Statement> =>
  SleepPerDay.derivation.derive(sleepSpansOf(foundOf(spans)), CONTEXT)

/** Each statement as the day, its code and its value: what a person reads of it. */
const valuesOf = (
  statements: ReadonlyArray<DerivedObservation.Statement>
): ReadonlyArray<readonly [string, string, number | null]> =>
  statements.map(({ key: [day, code], observed }) => [
    day,
    code ?? '',
    observed.valueQuantity?.value ?? observed.valueInteger,
  ])

/** The window a statement's code says its value is of. */
const partOfCode = (code: string): SleepWindow.Part =>
  code === 'night-sleep' || code === 'night-restful-sleep' ? 'night' : 'daytime'

/** Whether the rule reads a span as sleeping: final, and ending after it starts. */
const isReadAsSleeping = ({ activity, status, startSeconds, endSeconds }: SpanFields): boolean =>
  activity === 'sleeping' && status === 'final' && endSeconds > startSeconds

const intervalOf = ({ startSeconds, endSeconds }: SpanFields): SleepWindow.Interval => ({
  start: DateTime.unsafeMake(startSeconds * 1000),
  end: DateTime.unsafeMake(endSeconds * 1000),
})

const splitAtWindows = SleepWindow.split(CONTEXT.zone)

/** The hours the decoded sleeping spans among `spans` cover, overlaps counted once, worked out here by hand. */
const sleepingHoursOf = (spans: ReadonlyArray<SpanFields>): number => {
  const intervals = spans
    .filter(isReadAsSleeping)
    .map(({ startSeconds, endSeconds }) => [startSeconds, endSeconds] as const)
    .toSorted(([left], [right]) => left - right)
  const { coveredSeconds } = intervals.reduce(
    ({ coveredSeconds: covered, reachedSeconds }, [start, end]) => ({
      coveredSeconds: covered + Math.max(0, end - Math.max(start, reachedSeconds)),
      reachedSeconds: Math.max(reachedSeconds, end),
    }),
    { coveredSeconds: 0, reachedSeconds: Number.NEGATIVE_INFINITY }
  )
  return coveredSeconds / 3600
}

const daysOf = SleepPerDay.derivation.daysOf(CONTEXT.zone)

describe('SleepPerDay', () => {
  it('should take a night woken for ninety minutes as one night of 6 hours 40 minutes, its restful time within it', () => {
    const statements = statementsOf([
      span('sleeping', '2026-12-08T23:05:00-05:00', '2026-12-09T02:10:00-05:00'),
      span('sleeping', '2026-12-09T03:40:00-05:00', '2026-12-09T07:15:00-05:00'),
      span('restful', '2026-12-09T00:30:00-05:00', '2026-12-09T01:30:00-05:00'),
      span('restful', '2026-12-09T04:30:00-05:00', '2026-12-09T05:50:00-05:00'),
    ])
    expect({
      values: valuesOf(statements),
      period: statements.map(({ observed }) => [
        observed.effectivePeriod?.start,
        observed.effectivePeriod?.end,
      ]),
    }).toEqual({
      values: [
        ['2026-12-09', 'night-sleep', 6.67],
        ['2026-12-09', 'night-restful-sleep', 2.33],
      ],
      period: [0, 1].map(() => [
        DateTime.unsafeMake('2026-12-09T04:05:00Z'),
        DateTime.unsafeMake('2026-12-09T12:15:00Z'),
      ]),
    })
  })

  it('should take spans less than an hour apart as one night, its restful time within it', () => {
    expect(
      valuesOf(
        statementsOf([
          span('sleeping', '2026-12-25T23:00:00-05:00', '2026-12-26T03:00:00-05:00'),
          span('sleeping', '2026-12-26T03:30:00-05:00', '2026-12-26T07:00:00-05:00'),
          span('restful', '2026-12-26T00:30:00-05:00', '2026-12-26T02:30:00-05:00'),
        ])
      )
    ).toEqual([
      ['2026-12-26', 'night-sleep', 7.5],
      ['2026-12-26', 'night-restful-sleep', 2],
    ])
  })

  it("should count a 14:00 to 14:35 nap as the day's daytime sleep, beside its night", () => {
    expect(
      valuesOf(
        statementsOf([
          span('sleeping', '2026-12-25T23:00:00-05:00', '2026-12-26T07:00:00-05:00'),
          span('sleeping', '2026-12-26T14:00:00-05:00', '2026-12-26T14:35:00-05:00'),
        ])
      )
    ).toEqual([
      ['2026-12-26', 'night-sleep', 8],
      ['2026-12-26', 'night-restful-sleep', 0],
      ['2026-12-26', 'daytime-sleep', 0.58],
      ['2026-12-26', 'naps', 1],
    ])
  })

  it('should count two naps an afternoon apart as two, and the night after them as the next day’s', () => {
    expect(
      valuesOf(
        statementsOf([
          span('sleeping', '2026-12-08T23:00:00-05:00', '2026-12-09T07:15:00-05:00'),
          span('sleeping', '2026-12-09T14:00:00-05:00', '2026-12-09T14:45:00-05:00'),
          span('sleeping', '2026-12-09T15:15:00-05:00', '2026-12-09T15:30:00-05:00'),
          span('sleeping', '2026-12-09T19:00:00-05:00', '2026-12-09T19:30:00-05:00'),
          span('sleeping', '2026-12-09T22:30:00-05:00', '2026-12-10T06:30:00-05:00'),
        ])
      )
    ).toEqual([
      ['2026-12-09', 'night-sleep', 8.25],
      ['2026-12-09', 'night-restful-sleep', 0],
      ['2026-12-09', 'daytime-sleep', 1.5],
      ['2026-12-09', 'naps', 2],
      ['2026-12-10', 'night-sleep', 8],
      ['2026-12-10', 'night-restful-sleep', 0],
    ])
  })

  it("should count restful time only where it lies within the night's sleeping spans", () => {
    expect(
      valuesOf(
        statementsOf([
          span('sleeping', '2026-12-25T23:00:00-05:00', '2026-12-26T03:00:00-05:00'),
          span('sleeping', '2026-12-26T03:30:00-05:00', '2026-12-26T07:00:00-05:00'),
          span('restful', '2026-12-26T02:45:00-05:00', '2026-12-26T03:45:00-05:00'),
          span('restful', '2026-12-26T06:30:00-05:00', '2026-12-26T08:00:00-05:00'),
          span('restful', '2026-12-26T12:00:00-05:00', '2026-12-26T13:00:00-05:00'),
        ])
      )
    ).toEqual([
      ['2026-12-26', 'night-sleep', 7.5],
      ['2026-12-26', 'night-restful-sleep', 1],
    ])
  })

  it('should give each night its own restful spans, one that crosses midnight included', () => {
    expect(
      valuesOf(
        statementsOf([
          span('sleeping', '2026-12-24T23:00:00-05:00', '2026-12-25T03:00:00-05:00'),
          span('restful', '2026-12-25T00:00:00-05:00', '2026-12-25T00:30:00-05:00'),
          span('restful', '2026-12-25T01:00:00-05:00', '2026-12-25T02:00:00-05:00'),
          span('sleeping', '2026-12-25T20:00:00-05:00', '2026-12-25T23:30:00-05:00'),
          span('restful', '2026-12-25T23:00:00-05:00', '2026-12-26T01:15:00-05:00'),
          span('sleeping', '2026-12-26T01:00:00-05:00', '2026-12-26T07:00:00-05:00'),
          span('restful', '2026-12-26T03:00:00-05:00', '2026-12-26T04:00:00-05:00'),
          span('restful', '2026-12-26T05:00:00-05:00', '2026-12-26T05:30:00-05:00'),
          span('sleeping', '2026-12-26T23:00:00-05:00', '2026-12-27T06:00:00-05:00'),
          span('restful', '2026-12-27T00:00:00-05:00', '2026-12-27T01:00:00-05:00'),
          span('restful', '2026-12-27T02:00:00-05:00', '2026-12-27T03:00:00-05:00'),
        ])
      )
    ).toEqual([
      ['2026-12-25', 'night-sleep', 4],
      ['2026-12-25', 'night-restful-sleep', 1.5],
      ['2026-12-26', 'night-sleep', 9.5],
      ['2026-12-26', 'night-restful-sleep', 2.25],
      ['2026-12-27', 'night-sleep', 7],
      ['2026-12-27', 'night-restful-sleep', 2],
    ])
  })

  it('should split a sleep from 19:30 to 06:00 at 20:00, half an hour of daytime sleep but no nap and a night of ten hours, each from it', () => {
    const crossing = span('sleeping', '2026-12-25T19:30:00-05:00', '2026-12-26T06:00:00-05:00')
    const source = storedSpanOf(crossing)
    const statements = statementsOf([crossing])
    expect({
      values: valuesOf(statements),
      periods: statements.map(({ observed }) => [
        observed.effectivePeriod?.start,
        observed.effectivePeriod?.end,
      ]),
      sources: statements.map(({ sources }) => sources.map(({ id }) => id)),
      daysOfSource: daysOf(source),
    }).toEqual({
      values: [
        ['2026-12-25', 'daytime-sleep', 0.5],
        ['2026-12-25', 'naps', 0],
        ['2026-12-26', 'night-sleep', 10],
        ['2026-12-26', 'night-restful-sleep', 0],
      ],
      periods: [
        ...[0, 1].map(() => [
          DateTime.unsafeMake('2026-12-26T00:30:00Z'),
          DateTime.unsafeMake('2026-12-26T01:00:00Z'),
        ]),
        ...[0, 1].map(() => [
          DateTime.unsafeMake('2026-12-26T01:00:00Z'),
          DateTime.unsafeMake('2026-12-26T11:00:00Z'),
        ]),
      ],
      sources: statements.map(() => [source.id]),
      daysOfSource: ['2026-12-25', '2026-12-26'],
    })
  })

  it('should split a sleep from 08:00 to 13:00 at noon, four hours of night and one of daytime sleep but no nap on the same day, each from it', () => {
    const crossing = span('sleeping', '2026-12-26T08:00:00-05:00', '2026-12-26T13:00:00-05:00')
    const source = storedSpanOf(crossing)
    const statements = statementsOf([crossing])
    expect({
      values: valuesOf(statements),
      sources: statements.map(({ sources }) => sources.map(({ id }) => id)),
      daysOfSource: daysOf(source),
    }).toEqual({
      values: [
        ['2026-12-26', 'night-sleep', 4],
        ['2026-12-26', 'night-restful-sleep', 0],
        ['2026-12-26', 'daytime-sleep', 1],
        ['2026-12-26', 'naps', 0],
      ],
      sources: statements.map(() => [source.id]),
      daysOfSource: ['2026-12-26'],
    })
  })

  it('should take a night parted by a four-hour wake as one night', () => {
    expect(
      valuesOf(
        statementsOf([
          span('sleeping', '2026-12-08T22:00:00-05:00', '2026-12-09T02:00:00-05:00'),
          span('sleeping', '2026-12-09T06:00:00-05:00', '2026-12-09T11:00:00-05:00'),
        ])
      )
    ).toEqual([
      ['2026-12-09', 'night-sleep', 9],
      ['2026-12-09', 'night-restful-sleep', 0],
    ])
  })

  it('should give the night across the spring change its seven hours, and a sleep over the whole night window its fifteen', () => {
    expect([
      valuesOf(
        statementsOf([span('sleeping', '2026-03-07T23:00:00-05:00', '2026-03-08T07:00:00-04:00')])
      ),
      valuesOf(
        statementsOf([span('sleeping', '2026-03-07T19:00:00-05:00', '2026-03-08T13:00:00-04:00')])
      ),
    ]).toEqual([
      [
        ['2026-03-08', 'night-sleep', 7],
        ['2026-03-08', 'night-restful-sleep', 0],
      ],
      [
        ['2026-03-07', 'daytime-sleep', 1],
        ['2026-03-07', 'naps', 0],
        ['2026-03-08', 'night-sleep', 15],
        ['2026-03-08', 'night-restful-sleep', 0],
        ['2026-03-08', 'daytime-sleep', 1],
        ['2026-03-08', 'naps', 0],
      ],
    ])
  })

  it('should give the night across the fall change its nine hours, and a sleep over the whole night window its seventeen', () => {
    expect([
      valuesOf(
        statementsOf([span('sleeping', '2026-10-31T23:00:00-04:00', '2026-11-01T07:00:00-05:00')])
      ),
      valuesOf(
        statementsOf([span('sleeping', '2026-10-31T19:00:00-04:00', '2026-11-01T13:00:00-05:00')])
      ),
    ]).toEqual([
      [
        ['2026-11-01', 'night-sleep', 9],
        ['2026-11-01', 'night-restful-sleep', 0],
      ],
      [
        ['2026-10-31', 'daytime-sleep', 1],
        ['2026-10-31', 'naps', 0],
        ['2026-11-01', 'night-sleep', 17],
        ['2026-11-01', 'night-restful-sleep', 0],
        ['2026-11-01', 'daytime-sleep', 1],
        ['2026-11-01', 'naps', 0],
      ],
    ])
  })

  it('should take a night woken across the spring change as one night, on its day', () => {
    expect(
      valuesOf(
        statementsOf([
          span('sleeping', '2026-03-07T23:00:00-05:00', '2026-03-08T01:30:00-05:00'),
          span('sleeping', '2026-03-08T04:00:00-04:00', '2026-03-08T08:00:00-04:00'),
        ])
      )
    ).toEqual([
      ['2026-03-08', 'night-sleep', 6.5],
      ['2026-03-08', 'night-restful-sleep', 0],
    ])
  })

  it('should bound each night of a week of an hour of sleep every four hours to the sleep in its window, and not count the sleep from noon as a nap', () => {
    const firstStart = secondsAt('2026-12-01T00:00:00-05:00')
    const hourLongSleeps = Array.from({ length: 7 * 6 }, (_, index) => ({
      ...span('sleeping', '2026-12-01T00:00:00-05:00', '2026-12-01T01:00:00-05:00'),
      startSeconds: firstStart + index * 4 * 60 * 60,
      endSeconds: firstStart + (index * 4 + 1) * 60 * 60,
    }))
    const values = valuesOf(statementsOf(hourLongSleeps))
    const valuesUnder = (code: string): ReadonlyArray<number | null> =>
      values.filter(([, valueCode]) => valueCode === code).map(([, , value]) => value)
    expect({
      nights: valuesUnder('night-sleep'),
      daytimes: valuesUnder('daytime-sleep'),
      naps: valuesUnder('naps'),
    }).toEqual({
      nights: [3, 4, 4, 4, 4, 4, 4, 1],
      daytimes: [2, 2, 2, 2, 2, 2, 2],
      naps: [1, 1, 1, 1, 1, 1, 1],
    })
  })

  it('should make nothing of no spans, and nothing of restful spans alone', () => {
    expect([
      statementsOf([]),
      statementsOf([span('restful', '2026-12-26T00:30:00-05:00', '2026-12-26T02:30:00-05:00')]),
    ]).toEqual([[], []])
  })

  it('should make no nap of a span the watch has only begun, and leave it out saying why', () => {
    const begun = span('sleeping', '2026-12-26T14:00:00-05:00', '2026-12-26T14:00:00-05:00')
    const read = Derivation.decodeSources(SleepPerDay.derivation, PATIENT_ID, [storedSpanOf(begun)])
    expect({
      statements: statementsOf([begun]),
      leftOut: read.leftOut.map(({ reason }) => reason.includes('end after the start')),
    }).toEqual({ statements: [], leftOut: [true] })
  })

  it('should state at least a hundredth of an hour of sleep, and a restful time never above its night', () => {
    const leastOf: Record<string, number> = {
      'night-sleep': 0.01,
      'night-restful-sleep': 0,
      'daytime-sleep': 0.01,
      naps: 0,
    }
    fc.assert(
      fc.property(spanFieldsArb, (spans) => {
        const values = valuesOf(statementsOf(spans))
        const valueOf = (day: string, code: string): number | null =>
          values.find(([valueDay, valueCode]) => valueDay === day && valueCode === code)?.[2] ??
          null
        expect(
          values.map(([day, code, value]) => [
            day,
            code,
            (value ?? Number.NaN) >= (leastOf[code] ?? Number.NaN),
            code !== 'night-restful-sleep' ||
              (value ?? Number.NaN) <= (valueOf(day, 'night-sleep') ?? Number.NaN),
          ])
        ).toEqual(values.map(([day, code]) => [day, code, true, true]))
      }),
      { numRuns: RUNS }
    )
  })

  it('should state, over all days, the sleeping time the spans cover: none lost, none counted twice', () => {
    fc.assert(
      fc.property(spanFieldsArb, (spans) => {
        const sleepingValues = valuesOf(statementsOf(spans)).filter(
          ([, code]) => code === 'night-sleep' || code === 'daytime-sleep'
        )
        const statedHours = sleepingValues.reduce((total, [, , hours]) => total + (hours ?? 0), 0)
        // Each window with sleeping time is off by under 0.005 h: a value by its
        // rounding, a window that makes none by the time it drops.
        const windowsWithSleep = new Set(
          spans
            .filter(isReadAsSleeping)
            .flatMap((fields) =>
              splitAtWindows(intervalOf(fields)).map(({ window }) => `${window.day}/${window.part}`)
            )
        )
        const roundingHours = 0.005 * windowsWithSleep.size + 1e-9
        expect(Math.abs(statedHours - sleepingHoursOf(spans))).toBeLessThanOrEqual(roundingHours)
      }),
      { numRuns: RUNS }
    )
  })

  it("should keep each value's period within its window, a night's in the night and a daytime's in the daytime", () => {
    fc.assert(
      fc.property(spanFieldsArb, (spans) => {
        const statements = statementsOf(spans)
        const placingOf = (
          start: DateTime.Utc,
          end: DateTime.Utc
        ): readonly [string, SleepWindow.Part, boolean] => {
          const window = SleepWindow.containing(CONTEXT.zone)(start)
          return [
            window.day,
            window.part,
            DateTime.lessThan(start, end) && DateTime.lessThanOrEqualTo(end, window.end),
          ]
        }
        expect(
          statements.map(({ observed }) =>
            placingOf(
              observed.effectivePeriod?.start ?? DateTime.unsafeMake(0),
              observed.effectivePeriod?.end ?? DateTime.unsafeMake(0)
            )
          )
        ).toEqual(
          statements.map(({ key: [day, code] }) => [day, partOfCode(code ?? ''), true] as const)
        )
      }),
      { numRuns: RUNS }
    )
  })

  it('should place each value on its own day, each source on the day of every value it is a source of, and a sleeping span on the days of its windows, each making a value from it or none', () => {
    fc.assert(
      fc.property(spanFieldsArb, (spans) => {
        const found = foundOf(spans)
        const statements = statementsOf(spans)
        const made = Derivation.run(SleepPerDay.derivation, sleepSpansOf(found), CONTEXT)
        const sleepingSpansRead = Arr.filterMap(spans, (fields, index) =>
          Option.filter(Option.fromNullable(found[index]), () => isReadAsSleeping(fields)).pipe(
            Option.map((resource) => ({ resource, interval: intervalOf(fields) }))
          )
        )
        /** Whether every value of `window` (there may be none) has the span `id` among its sources. */
        const isSourceOfEveryValueIn =
          (id: string) =>
          (window: SleepWindow.Type): boolean =>
            statements
              .filter(
                ({ key: [day, code] }) =>
                  day === window.day && partOfCode(code ?? '') === window.part
              )
              .every(({ sources }) => sources.some((source) => source.id === id))
        const windowsOf = (interval: SleepWindow.Interval): ReadonlyArray<SleepWindow.Type> =>
          splitAtWindows(interval).map(({ window }) => window)
        expect({
          values: made.map(({ observation }) => daysOf(observation)),
          sourcesOnTheirValuesDay: statements.flatMap(({ key: [day], sources }) =>
            sources.map((source) => daysOf(source).includes(day))
          ),
          sleepingSpans: sleepingSpansRead.map(({ resource, interval }) => ({
            days: daysOf(resource),
            inEveryValueOfItsWindows: windowsOf(interval).every(
              isSourceOfEveryValueIn(resource.id)
            ),
          })),
        }).toEqual({
          values: statements.map(({ key: [day] }) => [day]),
          sourcesOnTheirValuesDay: statements.flatMap(({ sources }) => sources.map(() => true)),
          sleepingSpans: sleepingSpansRead.map(({ interval }) => ({
            days: Arr.dedupe(windowsOf(interval).map(({ day }) => day)),
            inEveryValueOfItsWindows: true,
          })),
        })
      }),
      { numRuns: RUNS }
    )
  })

  it('should make nothing of a ten-second sleep, nor of the ten seconds of a sleep before 20:00, and keep the night beside them', () => {
    expect([
      valuesOf(
        statementsOf([span('sleeping', '2026-12-26T03:00:00-05:00', '2026-12-26T03:00:10-05:00')])
      ),
      valuesOf(
        statementsOf([
          span('sleeping', '2026-12-25T23:00:00-05:00', '2026-12-26T07:00:00-05:00'),
          span('sleeping', '2026-12-26T19:59:50-05:00', '2026-12-26T20:00:20-05:00'),
        ])
      ),
    ]).toEqual([
      [],
      [
        ['2026-12-26', 'night-sleep', 8],
        ['2026-12-26', 'night-restful-sleep', 0],
        ['2026-12-27', 'night-sleep', 0.01],
        ['2026-12-27', 'night-restful-sleep', 0],
      ],
    ])
  })

  it('should count a sleep over the whole daytime as daytime sleep and no nap, and a nap beside it as one', () => {
    expect(
      valuesOf(
        statementsOf([
          span('sleeping', '2026-12-26T11:00:00-05:00', '2026-12-26T13:30:00-05:00'),
          span('sleeping', '2026-12-26T15:00:00-05:00', '2026-12-26T15:30:00-05:00'),
          span('sleeping', '2026-12-26T19:30:00-05:00', '2026-12-26T21:00:00-05:00'),
        ])
      )
    ).toEqual([
      ['2026-12-26', 'night-sleep', 1],
      ['2026-12-26', 'night-restful-sleep', 0],
      ['2026-12-26', 'daytime-sleep', 2.5],
      ['2026-12-26', 'naps', 1],
      ['2026-12-27', 'night-sleep', 1],
      ['2026-12-27', 'night-restful-sleep', 0],
    ])
  })

  it('should place a restful span from 19:00 to 21:00 on the night it counts in alone, not on the day of the nap before it', () => {
    const nap = span('sleeping', '2026-12-25T14:00:00-05:00', '2026-12-25T14:30:00-05:00')
    const restful = span('restful', '2026-12-25T19:00:00-05:00', '2026-12-25T21:00:00-05:00')
    const night = span('sleeping', '2026-12-25T20:30:00-05:00', '2026-12-26T06:00:00-05:00')
    const restfulSource = storedSpanOf(restful)
    const statements = statementsOf([nap, restful, night])
    expect({
      values: valuesOf(statements),
      daysOfRestful: daysOf(restfulSource),
      daysRestfulIsASourceOn: statements
        .filter(({ sources }) => sources.some(({ id }) => id === restfulSource.id))
        .map(({ key: [day] }) => day),
    }).toEqual({
      values: [
        ['2026-12-25', 'daytime-sleep', 0.5],
        ['2026-12-25', 'naps', 1],
        ['2026-12-26', 'night-sleep', 9.5],
        ['2026-12-26', 'night-restful-sleep', 0.5],
      ],
      daysOfRestful: ['2026-12-26'],
      daysRestfulIsASourceOn: ['2026-12-26'],
    })
  })

  it('should place a span with no end in the window its start is in, and what the rule does not read on no day', () => {
    expect(
      [
        storedUnendedSpanOf(
          span('sleeping', '2026-12-25T22:15:00-05:00', '2026-12-25T22:45:00-05:00')
        ),
        storedUnendedSpanOf(
          span('restful', '2026-12-25T13:00:00-05:00', '2026-12-25T13:30:00-05:00')
        ),
        storedSpanOf(span('sleeping', '2026-12-25T14:00:00-05:00', '2026-12-25T14:00:00-05:00')),
        storedSpanOf(span('walk', '2026-12-25T09:00:00-05:00', '2026-12-25T09:30:00-05:00')),
        storedSpanOf({
          ...span('sleeping', '2026-12-25T23:00:00-05:00', '2026-12-26T07:00:00-05:00'),
          status: 'entered-in-error',
        }),
      ].map(daysOf)
    ).toEqual([['2026-12-26'], ['2026-12-25'], ['2026-12-25'], [], []])
  })

  it('should derive three years of spans, and find the days of every one of them, each in well under a second', () => {
    const DAYS = 1100
    const firstMidnight = secondsAt('2024-01-01T00:00:00-05:00')
    const at = (day: number, hours: number): number => firstMidnight + day * 86_400 + hours * 3600
    const spansOfDay = (day: number): ReadonlyArray<SpanFields> =>
      (
        [
          ['sleeping', -1.5, 0.5],
          ['sleeping', 0.75, 2.5],
          ['sleeping', 3, 5],
          ['sleeping', 5.25, 6.75],
          ['sleeping', 14, 14.5],
          ['restful', -1, 0],
          ['restful', 1, 2],
          ['restful', 3.5, 4.5],
          ['restful', 5.5, 6.5],
          ['restful', 14.1, 14.4],
        ] as const
      ).map(([activity, startHours, endHours]) => ({
        ...span(activity, '2024-01-01T00:00:00-05:00', '2024-01-01T01:00:00-05:00'),
        startSeconds: at(day, startHours),
        endSeconds: at(day, endHours),
      }))
    const found = foundOf(Array.from({ length: DAYS }, (_, day) => spansOfDay(day)).flat())
    const spansRead = sleepSpansOf(found)
    const millisToRun = (run: () => unknown): number => {
      const started = performance.now()
      run()
      return performance.now() - started
    }
    const deriveMillis = millisToRun(() => SleepPerDay.derivation.derive(spansRead, CONTEXT))
    const findDaysMillis = millisToRun(() => found.map(daysOf))
    expect({
      spans: found.length,
      derivedInTime: deriveMillis < 2000,
      daysFoundInTime: findDaysMillis < 2000,
    }).toEqual({ spans: 11_000, derivedInTime: true, daysFoundInTime: true })
  }, 120_000)

  it('should make the same, from the same sources, in any order of spans', () => {
    fc.assert(
      fc.property(
        spanFieldsArb.chain((spans) =>
          fc.tuple(fc.constant(spans), fc.shuffledSubarray([...spans], { minLength: spans.length }))
        ),
        ([spans, shuffled]) => {
          const madeOf = (
            fields: ReadonlyArray<SpanFields>
          ): ReadonlyArray<{ observation: DerivedObservation.Type; sources: string[] }> =>
            Derivation.run(SleepPerDay.derivation, sleepSpansOf(foundOf(fields)), CONTEXT).map(
              ({ observation, sources }) => ({
                observation,
                sources: sources.map(literalReferenceOf),
              })
            )
          expect(madeOf(shuffled)).toEqual(madeOf(spans))
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should state the same values when a re-paired watch sends every span again', () => {
    fc.assert(
      fc.property(spanFieldsArb, (spans) => {
        const keyedValuesOf = (
          fields: ReadonlyArray<SpanFields>
        ): ReadonlyArray<Pick<DerivedObservation.Statement, 'key' | 'observed'>> =>
          statementsOf(fields).map(({ key, observed }) => ({ key, observed }))
        expect(
          keyedValuesOf([
            ...spans,
            ...spans.map((fields) => ({ ...fields, watchToken: 'third-watch' })),
          ])
        ).toEqual(keyedValuesOf(spans))
      }),
      { numRuns: RUNS }
    )
  })

  it('should make the same whatever versions the server holds the spans at', () => {
    fc.assert(
      fc.property(spanFieldsArb, fc.constantFrom('3', '40'), (spans, otherVersionId) => {
        const observationsOf = (
          fields: ReadonlyArray<SpanFields>
        ): ReadonlyArray<DerivedObservation.Type> =>
          Derivation.run(SleepPerDay.derivation, sleepSpansOf(foundOf(fields)), CONTEXT).map(
            ({ observation }) => observation
          )
        const before = observationsOf(spans)
        const after = observationsOf(
          spans.map((fields) => ({ ...fields, versionId: otherVersionId }))
        )
        expect(
          after.map((made, index) => DerivedObservation.isSameAs(before[index] ?? made)(made))
        ).toEqual(before.map(() => true))
        expect(after.length).toBe(before.length)
      }),
      { numRuns: RUNS }
    )
  })

  it('should leave out a span with no end, saying where in a line and why in full', () => {
    const unended = storedUnendedSpanOf(
      span('sleeping', '2026-12-26T00:00:00-05:00', '2026-12-26T06:00:00-05:00')
    )
    const read = Derivation.decodeSources(SleepPerDay.derivation, PATIENT_ID, [unended])
    expect({
      decoded: read.decoded,
      leftOut: read.leftOut.map(({ summary, reason }) => [summary, reason.includes('end')]),
    }).toEqual({
      decoded: [],
      leftOut: [['effectivePeriod.end: Expected DateTimeUtcFromSelf, actual null', true]],
    })
  })

  it('should read no walk, no run and no withdrawn span, and count none of them as left out', () => {
    const night = span('sleeping', '2026-12-25T23:00:00-05:00', '2026-12-26T07:00:00-05:00')
    const read = Derivation.decodeSources(
      SleepPerDay.derivation,
      PATIENT_ID,
      foundOf([
        span('walk', '2026-12-26T09:00:00-05:00', '2026-12-26T09:30:00-05:00'),
        span('run', '2026-12-26T10:00:00-05:00', '2026-12-26T10:30:00-05:00'),
        { ...night, status: 'entered-in-error' },
      ])
    )
    expect(read).toEqual({ decoded: [], leftOut: [] })
  })

  it("should leave out another patient's span, saying whose it is not", () => {
    const night = span('sleeping', '2026-12-25T23:00:00-05:00', '2026-12-26T07:00:00-05:00')
    const read = Derivation.decodeSources(SleepPerDay.derivation, PATIENT_ID, [
      storedSpanOf(night, OTHER_PATIENT_ID),
    ])
    expect({
      decoded: read.decoded,
      leftOut: read.leftOut.map(({ reason }) => reason),
    }).toEqual({ decoded: [], leftOut: [`is not about Patient/${PATIENT_ID}`] })
  })

  it('should count as left out only the sleep spans that could not be read', () => {
    fc.assert(
      fc.property(spanFieldsArb, (spans) => {
        const found = foundOf(spans)
        const unreadable = found.filter((_, index) => {
          const fields = spans[index]
          return (
            fields !== undefined &&
            (fields.activity === 'sleeping' || fields.activity === 'restful') &&
            fields.status === 'final' &&
            fields.endSeconds === fields.startSeconds
          )
        })
        expect(
          Derivation.decodeSources(SleepPerDay.derivation, PATIENT_ID, found).leftOut.map(
            ({ resource }) => resource
          )
        ).toEqual(unreadable)
      }),
      { numRuns: RUNS }
    )
  })
})
