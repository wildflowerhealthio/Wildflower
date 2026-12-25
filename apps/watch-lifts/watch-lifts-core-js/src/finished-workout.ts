import type * as Session from './session.ts'

/**
 * SKETCH (`apps/watch-lifts/docs/Watch Session Sketch.md`): declarations only,
 * exported from no entry yet. Final names.
 *
 * One lifter's finished workout, as the watch sends it and PebbleKit JS keeps
 * it until the settings page has written it to the lifter's record.
 *
 * @remarks
 * A namespace module — consumers speak `FinishedWorkout.Type`,
 * `FinishedWorkout.decodeWatchMessage`, `FinishedWorkout.Waiting`. Part of the
 * ES5 `pkjs` entry.
 *
 * @packageDocumentation
 */

/** One lifter's sets as entered on the wrist. Its id is {@link sessionId} with {@link lifterIndex}. */
interface FinishedWorkout {
  /** `Session.Type.id` of the session it was performed in. */
  readonly sessionId: string
  /** Which of the session's lifters. */
  readonly lifterIndex: number
  /** When start was pressed, in seconds since the epoch. */
  readonly startedAt: number
  /** When the last set was entered, in seconds since the epoch. */
  readonly endedAt: number
  /** The reps of each set entered, in order, one list per exercise of the session in its order; empty where none was entered. */
  readonly setRepsByExerciseIndex: ReadonlyArray<ReadonlyArray<number>>
}

/**
 * A finished workout with the session it indexes into, kept together so a
 * later session never takes the ids away.
 */
interface Waiting {
  readonly session: Session.Type
  readonly finishedWorkout: FinishedWorkout
}

/** The watch's `FinishedWorkout` bytes decoded (`finished-workout-wire.h`); `null` for bytes this build can't read. */
declare const decodeWatchMessage: (bytes: ReadonlyArray<number>) => FinishedWorkout | null

/** The answer that lets the watch stop sending it: sent only after {@link keep}'s result is in `localStorage`. */
declare const toReceivedMessage: (finishedWorkout: FinishedWorkout) => {
  readonly FinishedWorkoutReceived: ReadonlyArray<number>
}

/**
 * `waiting` with `finishedWorkout` kept beside the session it was performed
 * in, in place of an earlier copy of the same one. Unchanged when `session`
 * is another session: the phone can't say whose workout it is.
 */
declare const keep: (
  waiting: ReadonlyArray<Waiting>,
  session: Session.Type,
  finishedWorkout: FinishedWorkout
) => ReadonlyArray<Waiting>

/** `waiting` without the one the page has written. */
declare const forget: (
  waiting: ReadonlyArray<Waiting>,
  written: Pick<FinishedWorkout, 'sessionId' | 'lifterIndex'>
) => ReadonlyArray<Waiting>

/** The `localStorage` text keeping every finished workout not yet written, and its decode. */
declare const toStored: (waiting: ReadonlyArray<Waiting>) => string
declare const decodeStored: (stored: string | null) => ReadonlyArray<Waiting>

export { decodeStored, decodeWatchMessage, forget, keep, toReceivedMessage, toStored }
export type { FinishedWorkout as Type, Waiting }
