/**
 * Sleep spans as a Pebble's sync writes them, built by
 * `fhir-sync-pebble-core`'s own `HealthActivity.toObservation` and read back
 * as a server answers a search, for this package's tests.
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

const WATCH: WatchDevice.Reference = {
  display: 'pebble_time_2_black (emery, firmware 4.9.0)',
  identifier: { system: WatchDevice.WATCH_TOKEN_SYSTEM, value: 'watch-token' },
}

/** One span the watch recorded, in Unix seconds, and the version the server holds it at. */
interface SpanFields {
  readonly depth: 'sleeping' | 'restful'
  readonly startSeconds: number
  readonly endSeconds: number
  readonly versionId: string
}

const CODING_OF_DEPTH = {
  sleeping: HealthActivity.ACTIVITY_CODINGS[HealthActivity.HealthActivityType.Sleep],
  restful: HealthActivity.ACTIVITY_CODINGS[HealthActivity.HealthActivityType.RestfulSleep],
} as const

/** The sync's Observation of the span. */
const wireSpanOf = ({ depth, startSeconds, endSeconds }: SpanFields): HealthActivity.Observation =>
  HealthActivity.toObservation(
    { coding: CODING_OF_DEPTH[depth], startSeconds, endSeconds },
    PATIENT_ID,
    WATCH
  )

const decodeStored = Schema.decodeUnknownSync(StoredResourceSchema)

/** The span as a server holds it: the sync's Observation at `versionId`, decoded. */
const storedSpanOf = (fields: SpanFields): FhirResourceWithId =>
  decodeStored({ ...wireSpanOf(fields), meta: { versionId: fields.versionId } })

/** The span as a server would hold it had it no end. */
const storedUnendedSpanOf = (fields: SpanFields): FhirResourceWithId => {
  const wire = wireSpanOf(fields)
  return decodeStored({
    ...wire,
    effectivePeriod: { start: wire.effectivePeriod.start },
    meta: { versionId: fields.versionId },
  })
}

/** The sleep spans of `found`, as the rule reads them. */
const sleepSpansOf = (
  found: ReadonlyArray<FhirResourceWithId>
): ReadonlyArray<SleepPerDay.SleepSpan> =>
  Derivation.decodeSources(SleepPerDay.derivation, found).sources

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
 * minutes, up to ten hours long, each type's starts distinct as the watch's
 * ids require.
 */
const spanFieldsArb: fc.Arbitrary<ReadonlyArray<SpanFields>> = fc
  .tuple(
    fc.constantFrom(SPRING_WINDOW_START, FALL_WINDOW_START),
    fc.uniqueArray(
      fc.record({
        depth: fc.constantFrom('sleeping' as const, 'restful' as const),
        startMinute: fc.integer({ min: 0, max: WINDOW_SECONDS / 60 }),
        lengthMinutes: fc.integer({ min: 0, max: 10 * 60 }),
        versionId: fc.constantFrom('1', '2', '7'),
      }),
      {
        maxLength: 40,
        selector: ({ depth, startMinute }) => `${depth}/${startMinute}`,
      }
    )
  )
  .map(([windowStart, spans]) =>
    spans.map(({ depth, startMinute, lengthMinutes, versionId }) => ({
      depth,
      startSeconds: windowStart + startMinute * 60,
      endSeconds: windowStart + (startMinute + lengthMinutes) * 60,
      versionId,
    }))
  )

export { PATIENT_ID, secondsAt, sleepSpansOf, spanFieldsArb, storedSpanOf, storedUnendedSpanOf }
export type { SpanFields }
