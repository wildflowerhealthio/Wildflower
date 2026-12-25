import type { DateTime } from 'effect'

import type * as FinishedWorkout from './finished-workout.ts'

/**
 * SKETCH (`apps/watch-lifts/docs/Watch Session Explanation.md`): declarations
 * only, exported from no entry yet. Final names. For the settings page
 * (#1905), not the ES5 `pkjs` entry.
 *
 * A waiting finished workout as the inputs of Strength's
 * `PlannedWorkout.submit`.
 *
 * @packageDocumentation
 */

/**
 * `strength-core-js`'s `PlannedWorkout.IdToMint`, restated only because this
 * package does not depend on it yet; built, it is imported.
 */
type IdToMint =
  | { readonly resourceType: 'Procedure' }
  | { readonly resourceType: 'Observation'; readonly exerciseId: string; readonly setIndex: number }
  | { readonly resourceType: 'ServiceRequest'; readonly exerciseId: string }

/** `PlannedWorkout.submit`'s inputs, less the planned workout the page makes afresh from the record. */
interface WorkoutSubmission {
  /** `Session.LifterOfRecord.patientId`: the `subject`, and whose record to read the planned workout from. */
  readonly patientId: string
  /** The `ExerciseRequest` ids the workout was performed against, by exercise id: the page writes only if the planned workout it makes still has exactly these. */
  readonly exerciseRequestIdByExerciseId: Readonly<Record<string, string>>
  readonly start: DateTime.Utc
  readonly end: DateTime.Utc
  /** `PlannedWorkout.SetRepsByExerciseId`: each exercise with a set entered, under the exercise id the session kept for its index. */
  readonly setRepsByExerciseId: Readonly<Record<string, ReadonlyArray<number>>>
  /**
   * The same id for the same resource on every write: the session's id, the
   * lifter's index, then the resource's place, as
   * `wl-<sessionId>-<lifterIndex>` for the `Procedure`, with
   * `-<exerciseIndex>-<setIndex, two digits>` for an `Observation` and
   * `-<exerciseIndex>-next` for a `ServiceRequest`. The exercise is named by
   * its index in the session, as on the wire, never by its id, a slug of any
   * length: the longest id is 28 characters, within FHIR's 64.
   */
  readonly mintId: (idToMint: IdToMint) => string
}

declare const fromWaiting: (waiting: FinishedWorkout.Waiting) => WorkoutSubmission

export { fromWaiting }
export type { IdToMint, WorkoutSubmission as Type }
