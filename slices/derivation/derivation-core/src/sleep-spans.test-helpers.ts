/**
 * Activity spans as a Pebble's sync writes them, built by
 * `fhir-sync-pebble-core`'s own `HealthActivity.toObservation` and read back
 * as a server answers a search, for the tests of this package and of an app
 * that shows its rules (`./test-helpers`).
 *
 * @packageDocumentation
 */
import {
  type FhirResourceWithId,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import { HealthActivity, WatchDevice } from '@wildflowerhealthio/fhir-sync-pebble-core/pkjs'
import { DateTime, FastCheck as fc, Schema } from 'effect'

import { Derivation, SleepPerDay } from './index.ts'

const PATIENT_ID = 'p-1'

/** Another patient, whose spans and values a careless server might answer with. */
const OTHER_PATIENT_ID = 'p-2'

/** One span a watch recorded, in Unix seconds, and how the server holds it. */
interface SpanFields {
  readonly activity: 'sleeping' | 'restful' | 'walk' | 'run'
  readonly startSeconds: number
  readonly endSeconds: number
  readonly versionId: string
  /** Which watch sent it: a re-paired watch sends the same span under a new token. */
  readonly watchToken: string
  readonly status: 'final' | 'entered-in-error'
}

const CODING_OF_ACTIVITY = {
  sleeping: HealthActivity.ACTIVITY_CODINGS[HealthActivity.HealthActivityType.Sleep],
  restful: HealthActivity.ACTIVITY_CODINGS[HealthActivity.HealthActivityType.RestfulSleep],
  walk: HealthActivity.ACTIVITY_CODINGS[HealthActivity.HealthActivityType.Walk],
  run: HealthActivity.ACTIVITY_CODINGS[HealthActivity.HealthActivityType.Run],
} as const

/** The sync's Observation of the span, for `patientId`. */
const wireSpanOf = (
  { activity, startSeconds, endSeconds, watchToken, status }: SpanFields,
  patientId: string
): Omit<HealthActivity.Observation, 'status'> & { readonly status: SpanFields['status'] } => ({
  ...HealthActivity.toObservation(
    { coding: CODING_OF_ACTIVITY[activity], startSeconds, endSeconds },
    patientId,
    {
      display: 'pebble_time_2_black (emery, firmware 4.9.0)',
      identifier: { system: WatchDevice.WATCH_TOKEN_SYSTEM, value: watchToken },
    }
  ),
  status,
})

const decodeFound = Schema.decodeUnknownSync(StoredResourceSchema)

/** The span as a server holds it: the sync's Observation at `versionId`, decoded. */
const storedSpanOf = (fields: SpanFields, patientId: string = PATIENT_ID): FhirResourceWithId =>
  decodeFound({ ...wireSpanOf(fields, patientId), meta: { versionId: fields.versionId } })

/** `spans` as a search of {@link PATIENT_ID}'s record finds them. */
const foundOf = (spans: ReadonlyArray<SpanFields>): ReadonlyArray<FhirResourceWithId> =>
  spans.map((fields) => storedSpanOf(fields))

/** The span as a server would hold it had it no end. */
const storedUnendedSpanOf = (fields: SpanFields): FhirResourceWithId => {
  const wire = wireSpanOf(fields, PATIENT_ID)
  return decodeFound({
    ...wire,
    effectivePeriod: { start: wire.effectivePeriod.start },
    meta: { versionId: fields.versionId },
  })
}

/** The sleep spans of `found`, as the rule reads them for {@link PATIENT_ID}. */
const sleepSpansOf = (
  found: ReadonlyArray<FhirResourceWithId>
): ReadonlyArray<SleepPerDay.SleepSpan> =>
  Derivation.decodeSources(SleepPerDay.derivation, PATIENT_ID, found).decoded

/** Unix seconds of a local wall time in New York, written with its offset: `2026-03-08T07:00:00-04:00`. */
const secondsAt = (isoWithOffset: string): number =>
  Math.floor(DateTime.toEpochMillis(DateTime.unsafeMake(isoWithOffset)) / 1000)

/** 2026-02-26, ten days before New York's spring forward. */
const SPRING_WINDOW_START = secondsAt('2026-02-26T00:00:00-05:00')
/** 2026-10-22, ten days before New York's fall back. */
const FALL_WINDOW_START = secondsAt('2026-10-22T00:00:00-04:00')
const WINDOW_SECONDS = 20 * 24 * 60 * 60

/**
 * Spans over twenty days around one of New York's two clock changes: whole
 * seconds, as a Pebble says them, up to ten hours long and often under two
 * minutes, mostly sleep with walks and runs among them,
 * some withdrawn, some sent again by a re-paired watch, each watch's starts
 * of one activity distinct as its ids require.
 */
const spanFieldsArb: fc.Arbitrary<ReadonlyArray<SpanFields>> = fc
  .tuple(
    fc.constantFrom(SPRING_WINDOW_START, FALL_WINDOW_START),
    fc.uniqueArray(
      fc.record({
        activity: fc.constantFrom(
          'sleeping' as const,
          'sleeping' as const,
          'sleeping' as const,
          'restful' as const,
          'restful' as const,
          'walk' as const,
          'run' as const
        ),
        startSecond: fc.integer({ min: 0, max: WINDOW_SECONDS }),
        lengthSeconds: fc.oneof(
          fc.integer({ min: 0, max: 120 }),
          fc.integer({ min: 0, max: 10 * 60 * 60 })
        ),
        versionId: fc.constantFrom('1', '2', '7'),
        status: fc.constantFrom(
          'final' as const,
          'final' as const,
          'final' as const,
          'entered-in-error' as const
        ),
        alsoFromRePairedWatch: fc.boolean(),
      }),
      {
        maxLength: 40,
        selector: ({ activity, startSecond }) => `${activity}/${startSecond}`,
      }
    )
  )
  .map(([windowStart, spans]) =>
    spans.flatMap(
      ({ activity, startSecond, lengthSeconds, versionId, status, alsoFromRePairedWatch }) => {
        const span: SpanFields = {
          activity,
          startSeconds: windowStart + startSecond,
          endSeconds: windowStart + startSecond + lengthSeconds,
          versionId,
          watchToken: 'first-watch',
          status,
        }
        return alsoFromRePairedWatch ? [span, { ...span, watchToken: 're-paired-watch' }] : [span]
      }
    )
  )

export {
  foundOf,
  OTHER_PATIENT_ID,
  PATIENT_ID,
  secondsAt,
  sleepSpansOf,
  spanFieldsArb,
  storedSpanOf,
  storedUnendedSpanOf,
}
export type { SpanFields }
