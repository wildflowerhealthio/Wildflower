import type * as SessionSketch from './session-sketch.ts'
import type * as Session from './session.ts'

/**
 * SKETCH (`apps/watch-lifts/docs/Watch Session Explanation.md`): declarations
 * only, exported from no entry yet. Final names.
 *
 * One lifter's finished workout, as the watch sends it and PebbleKit JS keeps
 * it until the settings page has written it to the lifter's record.
 *
 * @remarks
 * A namespace module — consumers speak `FinishedWorkout.Type`,
 * `FinishedWorkout.decodeWatchMessage`, `FinishedWorkout.receive`. Part of
 * the ES5 `pkjs` entry.
 *
 * @packageDocumentation
 */

/** Which finished workout: its id. */
interface FinishedWorkoutId {
  /** `Session.Type.id` of the session it was performed in. */
  readonly sessionId: string
  /** Which of the session's lifters. */
  readonly lifterIndex: number
}

/** One lifter's sets as entered on the wrist. */
interface FinishedWorkout extends FinishedWorkoutId {
  /** When start was pressed, in seconds since the epoch. */
  readonly startedAt: number
  /** When the last set was entered, in seconds since the epoch. */
  readonly endedAt: number
  /** The reps of each set entered, in order, one list per exercise of the session in its order; empty where none was entered. */
  readonly setRepsByExerciseIndex: ReadonlyArray<ReadonlyArray<number>>
}

/**
 * A finished workout with its own copy of the session it indexes into, so
 * it can be written however many sessions the page has saved since.
 */
interface Waiting {
  readonly session: Session.Type
  readonly finishedWorkout: FinishedWorkout
}

/** Everything PebbleKit JS keeps in `localStorage`, read and written as one value. */
interface PhoneKept {
  /** The sessions a workout may still come back from (`Session.Sent`). */
  readonly sent: SessionSketch.Sent
  /** The finished workouts the page has not written yet. */
  readonly waiting: ReadonlyArray<Waiting>
  /**
   * The finished workouts the page has written, of the sessions still in
   * {@link sent}: a late resend of one is answered and not kept again.
   */
  readonly written: ReadonlyArray<FinishedWorkoutId>
}

/** What {@link receive} did with a finished workout from the watch. */
type Received =
  /**
   * Its session was in `sent`, or it was already waiting: it is in `waiting`,
   * in place of any earlier copy, and the sessions sent before its own are
   * gone from `sent`, with their `written` ids. Answer the watch.
   */
  | { readonly kind: 'Kept'; readonly kept: PhoneKept }
  /** The page has written it already. Nothing changes. Answer the watch, so it stops sending. */
  | { readonly kind: 'AlreadyWritten' }
  /**
   * The phone has no session with its id: it can't say whose workout it is.
   * Nothing changes and the watch is not answered, so the watch keeps the
   * workout and says it is waiting.
   */
  | { readonly kind: 'SessionNotSent' }

/** The watch's `FinishedWorkout` bytes decoded (`finished-workout-wire.h`); `null` for bytes this build can't read. */
declare const decodeWatchMessage: (bytes: ReadonlyArray<number>) => FinishedWorkout | null

/** What to do with a finished workout the watch sent, and what the phone keeps afterwards. */
declare const receive: (kept: PhoneKept, finishedWorkout: FinishedWorkout) => Received

/** The answer that lets the watch stop sending it: sent only once {@link receive}'s `kept` is in `localStorage`. */
declare const toReceivedMessage: (finishedWorkoutId: FinishedWorkoutId) => {
  readonly FinishedWorkoutReceived: ReadonlyArray<number>
}

/** `kept` once the page has written a waiting workout: out of `waiting`, into `written` while its session is in `sent`. */
declare const markWritten: (kept: PhoneKept, written: FinishedWorkoutId) => PhoneKept

/** `kept` with `session` saved by the page (`Session.rememberSent`). */
declare const withSessionSent: (kept: PhoneKept, session: Session.Type) => PhoneKept

/** The `localStorage` text keeping `kept`, and its decode: nothing kept for no text, or for text this build can't decode. */
declare const toStored: (kept: PhoneKept) => string
declare const decodeStored: (stored: string | null) => PhoneKept

export {
  decodeStored,
  decodeWatchMessage,
  markWritten,
  receive,
  toReceivedMessage,
  toStored,
  withSessionSent,
}
export type { FinishedWorkout as Type, FinishedWorkoutId as Id, PhoneKept, Received, Waiting }
