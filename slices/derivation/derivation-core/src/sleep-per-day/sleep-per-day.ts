import type { Observation } from '@wildflowerhealthio/fhir-r4/resources'
import type { Brand, DateTime, Duration } from 'effect'

import type * as Derivation from '../derivation/derivation.ts'

/**
 * How long a person slept, day by day: one Observation of LOINC's sleep
 * duration (93832-4) for each day a sleep span ends on, from the sleep spans
 * a Pebble records.
 *
 * @remarks
 * The rules, each of which could change without the others:
 *
 * - **Which day.** A span belongs to the day it ends on, in the context's
 *   zone: last night's sleep is today's.
 * - **How long.** The time covered by the day's sleeping spans, overlaps
 *   counted once. Whole minutes.
 * - **Restful.** The time covered by the day's restful spans, as a component
 *   under Pebble's own code. It is within the sleeping time, not added to it.
 * - **When.** `effectivePeriod` is from the first span's start to the last
 *   span's end, so the Observation sits where the sleep was.
 */
declare const derivation: Derivation.Type<SleepSpan>

/**
 * One span of sleep a watch recorded: a Pebble `HealthActivity` Observation
 * valued `HealthActivitySleep` or `HealthActivityRestfulSleep`, with both ends
 * of its `effectivePeriod`.
 */
interface SleepSpan extends Observation.Type, Brand.Brand<'SleepSpan'> {
  readonly id: string
  readonly effectivePeriod: { readonly start: DateTime.Utc; readonly end: DateTime.Utc }
}

type Depth = 'sleeping' | 'restful'
declare const depthOf: (span: SleepSpan) => Depth

/** The local date a span belongs to: `2026-12-26`. The statement's key. */
declare const dayOf: (zone: DateTime.TimeZone) => (span: SleepSpan) => string

/** The time `spans` cover, overlaps counted once. */
declare const timeCovered: (spans: ReadonlyArray<SleepSpan>) => Duration.Duration

export { dayOf, depthOf, derivation, timeCovered }
export type { Depth, SleepSpan }
