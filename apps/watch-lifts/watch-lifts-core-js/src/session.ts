/**
 * SKETCH (`apps/watch-lifts/docs/Watch Session Sketch.md`): declarations only,
 * exported from no entry yet. Final names; takes the place of `Lifts`,
 * `PhoneSettings` and `LiftSettings`.
 *
 * The session: the planned workouts of the one or two lifters sharing a bar,
 * as the settings page hands them to the watchapp's PebbleKit JS, which keeps
 * the session and sends the watch what it shows.
 *
 * @remarks
 * A namespace module — consumers speak `Session.Type`, `Session.make`,
 * `Session.toWatchMessage`. Part of the ES5 `pkjs` entry, so it imports
 * nothing and decodes by hand; the page's Effect Schema is pinned to
 * {@link Session} as `LiftSettings.Schema` is to `PhoneSettings.Settings`.
 *
 * The watch never sees an id but the session's: it names lifters and
 * exercises by their index here, and the phone, which kept the session,
 * reads the ids back from it (`FinishedWorkout`).
 *
 * @packageDocumentation
 */

/** The caps, the same numbers as the watch's `session.h`; `test/session-wire.test.ts` holds the two together. */
declare const MAX_LIFTERS: 2
declare const MAX_EXERCISES: 6
declare const MAX_SETS: 8
declare const MAX_REPS: 99
/** UTF-8 bytes a name may take on the watch; {@link toWatchMessage} cuts a longer one at a character. */
declare const LIFTER_NAME_BYTES: 11
declare const EXERCISE_NAME_BYTES: 19
/** The heaviest load, in the session's unit; loads are multiples of 0.5. */
declare const MAX_LOAD: 999.5

/** Strength's `Load` units, as UCUM codes. One bar, so one unit for the session. */
type LoadUnit = '[lb_av]' | 'kg'

/** Someone lifting in the session. */
interface Lifter {
  /** The display name the watch shows. */
  readonly name: string
  /** The id of the lifter's Patient, whose record the workout is written to. Arrives with #1904. */
  readonly patientId: string
}

/** What one lifter is asked for at one exercise: sets × reps at a load. */
interface PlannedExercise {
  /** The id of the `ExerciseRequest` it was read from, checked still active before writing. Arrives with #1904. */
  readonly exerciseRequestId: string
  /** In the session's unit, a multiple of 0.5 up to {@link MAX_LOAD}. */
  readonly load: number
  /** 1 to {@link MAX_SETS}. */
  readonly sets: number
  /** 1 to {@link MAX_REPS}. */
  readonly reps: number
}

/** One exercise of the session. */
interface SessionExercise {
  /** Strength's exercise id (`ExerciseConcept.idOf`); stays on the phone. */
  readonly exerciseId: string
  /** The name the watch shows. */
  readonly name: string
  /** What each lifter is asked for, one per {@link Session.lifters} entry in its order; `null` where the lifter's planned workout lacks the exercise. */
  readonly planned: ReadonlyArray<PlannedExercise | null>
}

/** The session the page hands over and PebbleKit JS keeps. */
interface Session {
  /** Minted by the page for each session it makes: 16 hex digits, the watch's 8 id bytes. */
  readonly id: string
  readonly unit: LoadUnit
  /** The weight of the empty bar, in {@link unit}. */
  readonly barWeight: number
  /** One or two; the first goes first at every exercise. */
  readonly lifters: ReadonlyArray<Lifter>
  /** One to {@link MAX_EXERCISES}, in the order performed. */
  readonly exercises: ReadonlyArray<SessionExercise>
}

/** One lifter and the exercises of their planned workout, in its order: what the page has in hand per lifter. */
interface LifterAndPlannedExercises {
  readonly lifter: Lifter
  readonly plannedExercises: ReadonlyArray<
    PlannedExercise & { readonly exerciseId: string; readonly name: string }
  >
}

/** Why {@link make} refuses: named cases the page can say. */
type NotOneSession =
  | { readonly kind: 'NoLifterOrTooMany'; readonly lifterCount: number }
  | { readonly kind: 'TooManyExercises'; readonly exerciseIds: ReadonlyArray<string> }
  | { readonly kind: 'PastACap'; readonly exerciseId: string; readonly lifterName: string }

/**
 * The session of these lifters: one list of exercises, the first lifter's in
 * their order, then any only the second has, so no caller lines two lists up
 * by position.
 *
 * @returns The session, or why these planned workouts are not one
 */
declare const make: (inputs: {
  readonly id: string
  readonly unit: LoadUnit
  readonly barWeight: number
  readonly lifters: ReadonlyArray<LifterAndPlannedExercises>
}) => Session | NotOneSession

/** The AppMessage dictionary the watch receives, keyed by `messageKeys` name. */
interface WatchMessage {
  /** {@link WIRE_BYTES} bytes, laid out as `session-wire.h` says. */
  readonly Session: ReadonlyArray<number>
}

/** The watch's `SESSION_WIRE_SIZE`. */
declare const WIRE_BYTES: 206

/** The message the watch takes the session from; `test/session-wire.test.ts` round-trips it through `session_wire_decode`. */
declare const toWatchMessage: (session: Session) => WatchMessage

/** The page's `webviewclosed` response decoded; throws when it is not a session. */
declare const decodeResponse: (response: string) => Session

/** The `localStorage` text keeping the session to send whenever the watchapp starts. */
declare const toStored: (session: Session) => string

/** What {@link toStored} wrote; `null` for none, or for one this build can't decode, which the next save overwrites. */
declare const decodeStored: (stored: string | null) => Session | null

export {
  decodeResponse,
  decodeStored,
  EXERCISE_NAME_BYTES,
  LIFTER_NAME_BYTES,
  make,
  MAX_EXERCISES,
  MAX_LIFTERS,
  MAX_LOAD,
  MAX_REPS,
  MAX_SETS,
  toStored,
  toWatchMessage,
  WIRE_BYTES,
}
export type {
  Lifter,
  LifterAndPlannedExercises,
  LoadUnit,
  NotOneSession,
  PlannedExercise,
  Session as Type,
  SessionExercise as Exercise,
  WatchMessage,
}
