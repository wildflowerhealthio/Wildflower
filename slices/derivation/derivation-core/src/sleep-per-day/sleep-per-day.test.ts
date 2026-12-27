import { literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { DateTime, FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { Derivation, DerivedObservation, SleepPerDay } from '../index.ts'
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

/** The New York date of `instant`, by the platform's own time zone data. */
const newYorkDateOf = (instant: DateTime.Utc): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(DateTime.toDateUtc(instant))

describe('SleepPerDay', () => {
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

  it("should count a short sleep as a nap of the day it ends on, beside that day's night", () => {
    expect(
      valuesOf(
        statementsOf([
          span('sleeping', '2026-12-25T23:00:00-05:00', '2026-12-26T07:00:00-05:00'),
          span('sleeping', '2026-12-26T14:00:00-05:00', '2026-12-26T14:40:00-05:00'),
        ])
      )
    ).toEqual([
      ['2026-12-26', 'night-sleep', 8],
      ['2026-12-26', 'night-restful-sleep', 0],
      ['2026-12-26', 'daytime-sleep', 0.67],
      ['2026-12-26', 'naps', 1],
    ])
  })

  it('should split spans an hour apart into two sleeps, and make no night of sleeps under three hours', () => {
    expect(
      valuesOf(
        statementsOf([
          span('sleeping', '2026-12-25T23:00:00-05:00', '2026-12-26T01:00:00-05:00'),
          span('sleeping', '2026-12-26T02:00:00-05:00', '2026-12-26T04:00:00-05:00'),
          span('restful', '2026-12-26T00:00:00-05:00', '2026-12-26T00:30:00-05:00'),
        ])
      )
    ).toEqual([
      ['2026-12-26', 'daytime-sleep', 4],
      ['2026-12-26', 'naps', 2],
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

  it('should give each night its own restful spans, one that began in an earlier sleep included', () => {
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
      ['2026-12-25', 'daytime-sleep', 3.5],
      ['2026-12-25', 'naps', 1],
      ['2026-12-26', 'night-sleep', 6],
      ['2026-12-26', 'night-restful-sleep', 1.75],
      ['2026-12-27', 'night-sleep', 7],
      ['2026-12-27', 'night-restful-sleep', 2],
    ])
  })

  it('should give the night across the spring change its seven hours, on the day it ends', () => {
    expect(
      valuesOf(
        statementsOf([span('sleeping', '2026-03-07T23:00:00-05:00', '2026-03-08T07:00:00-04:00')])
      )
    ).toEqual([
      ['2026-03-08', 'night-sleep', 7],
      ['2026-03-08', 'night-restful-sleep', 0],
    ])
  })

  it('should give the night across the fall change its nine hours, and a late nap its own day', () => {
    expect(
      valuesOf(
        statementsOf([
          span('sleeping', '2026-10-31T23:00:00-04:00', '2026-11-01T07:00:00-05:00'),
          span('sleeping', '2026-11-01T23:00:00-05:00', '2026-11-01T23:30:00-05:00'),
        ])
      )
    ).toEqual([
      ['2026-11-01', 'night-sleep', 9],
      ['2026-11-01', 'night-restful-sleep', 0],
      ['2026-11-01', 'daytime-sleep', 0.5],
      ['2026-11-01', 'naps', 1],
    ])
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

  it('should state a night of three hours or more, naps of some time, and a restful time never above its night', () => {
    const leastOf: Record<string, number> = {
      'night-sleep': 3,
      'night-restful-sleep': 0,
      'daytime-sleep': 0.01,
      naps: 1,
    }
    fc.assert(
      fc.property(spanFieldsArb, (spans) => {
        const values = valuesOf(statementsOf(spans))
        const valueOf = (day: string, code: string): number | null =>
          values.find(([valueDay, valueCode]) => valueDay === day && valueCode === code)?.[2] ??
          null
        for (const [day, code, value] of values) {
          expect(value).toBeGreaterThanOrEqual(leastOf[code] ?? Number.NaN)
          if (code === 'night-restful-sleep') {
            expect(value).toBeLessThanOrEqual(valueOf(day, 'night-sleep') ?? -1)
          }
        }
      }),
      { numRuns: RUNS }
    )
  })

  it('should give each value the New York date its sleep ends on, as the platform reckons it', () => {
    fc.assert(
      fc.property(spanFieldsArb, (spans) => {
        const statements = statementsOf(spans)
        expect(statements.map(({ key: [day] }) => day)).toEqual(
          statements.map(({ observed }) =>
            newYorkDateOf(observed.effectivePeriod?.end ?? DateTime.unsafeMake(0))
          )
        )
      }),
      { numRuns: RUNS }
    )
  })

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

  it('should leave out a span with no end, saying why', () => {
    const unended = storedUnendedSpanOf(
      span('sleeping', '2026-12-26T00:00:00-05:00', '2026-12-26T06:00:00-05:00')
    )
    const read = Derivation.decodeSources(SleepPerDay.derivation, PATIENT_ID, [unended])
    expect({
      decoded: read.decoded,
      leftOut: read.leftOut.map(({ reason }) => reason.includes('end')),
    }).toEqual({ decoded: [], leftOut: [true] })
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
