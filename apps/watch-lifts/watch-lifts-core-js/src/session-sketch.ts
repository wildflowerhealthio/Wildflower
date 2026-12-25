import type * as Session from './session.ts'

/**
 * SKETCH (`apps/watch-lifts/docs/Watch Session Explanation.md`): declarations
 * only, exported from no entry yet. What `session.ts` gains once the page
 * signs in (#1904) and finished workouts come back (#1903), under the names
 * it will have there: `Session.decodeResponse`, `Session.Sent`,
 * `Session.rememberSent`, `Session.lastSent`, `Session.sentWithId`.
 *
 * @packageDocumentation
 */

/** What `Session.Lifter` gains with #1904. */
interface LifterOfRecord extends Session.Lifter {
  /** The id of the lifter's Patient, whose record the workout is written to. */
  readonly patientId: string
}

/** What `Session.PlannedExercise` gains with #1904. */
interface PlannedExerciseOfRecord extends Session.PlannedExercise {
  /** The id of the `ExerciseRequest` it was read from, checked still active before writing. */
  readonly exerciseRequestId: string
}

/** The page's `webviewclosed` response decoded; throws when it is not a session. */
declare const decodeResponse: (response: string) => Session.Type

/**
 * Every session the phone has sent the watch and may still get a workout
 * back from, oldest first. The last is the one sent whenever the watchapp
 * starts. A session leaves only through `FinishedWorkout.receive`: when a
 * workout of a later one arrives, the watch, which holds one session at a
 * time, can no longer hold it.
 */
type Sent = ReadonlyArray<Session.Type>

/** `sent` with `session` as its last: the page saved it. One with its id already there is replaced where it is. */
declare const rememberSent: (sent: Sent, session: Session.Type) => Sent

/** The session to send when the watchapp starts; `null` before the page has saved any. */
declare const lastSent: (sent: Sent) => Session.Type | null

/** The one of `sent` with this id, wherever it is; `null` when the phone has forgotten it or never sent it. */
declare const sentWithId: (sent: Sent, sessionId: string) => Session.Type | null

// `sent` is stored as part of `FinishedWorkout.PhoneKept`, one `localStorage` value.

export { decodeResponse, lastSent, rememberSent, sentWithId }
export type { LifterOfRecord, PlannedExerciseOfRecord, Sent }
