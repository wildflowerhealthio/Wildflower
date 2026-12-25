/**
 * The session: the planned workouts of the one or two lifters sharing a bar,
 * as the watchapp's PebbleKit JS sends them to the watch.
 *
 * @remarks
 * A namespace module — consumers speak `Session.Type`, `Session.make`,
 * `Session.toWatchMessage`. Part of the ES5 `pkjs` entry, so it imports
 * nothing and uses no ES2015 library call.
 *
 * The watch never sees an id but the session's: it names lifters and
 * exercises by their index here.
 *
 * @packageDocumentation
 */

/** The caps, the same numbers as the watch's `session.h`; the app's `test/session-wire.test.ts` holds the two together. */
const MAX_LIFTERS = 2
const MAX_EXERCISES = 6
const MAX_SETS = 8
const MAX_REPS = 99
/** UTF-8 bytes a name may take on the watch; {@link toWatchMessage} cuts a longer one at a character. */
const LIFTER_NAME_BYTES = 11
const EXERCISE_NAME_BYTES = 19
/** The heaviest load, in the session's unit; loads are multiples of 0.5. */
const MAX_LOAD = 999.5
/** The bytes of a session's id on the watch; the id is twice as many hex digits. */
const ID_BYTES = 8

/** Strength's `Load` units, as UCUM codes. One bar, so one unit for the session. */
type LoadUnit = '[lb_av]' | 'kg'

/** Someone lifting in the session. */
interface Lifter {
  /** The display name the watch shows. */
  readonly name: string
}

/** What one lifter is asked for at one exercise: sets × reps at a load. */
interface PlannedExercise {
  /** In the session's unit, a multiple of 0.5 from 0 to {@link MAX_LOAD}. */
  readonly load: number
  /** 1 to {@link MAX_SETS}. */
  readonly sets: number
  /** 1 to {@link MAX_REPS}. */
  readonly reps: number
}

/** One exercise of the session. */
interface SessionExercise {
  /** Which exercise it is, to whoever made the session; stays on the phone. */
  readonly exerciseId: string
  /** The name the watch shows. */
  readonly name: string
  /** What each lifter is asked for, one per {@link Session.lifters} entry in its order; `null` where the lifter's planned workout lacks the exercise. */
  readonly planned: ReadonlyArray<PlannedExercise | null>
}

/** The session PebbleKit JS sends the watch. */
interface Session {
  /** Minted by the settings page for each session it makes ({@link idOfBytes}): 16 lowercase hex digits, the watch's {@link ID_BYTES} id bytes. */
  readonly id: string
  readonly unit: LoadUnit
  /** The weight of the empty bar, in {@link unit}. */
  readonly barWeight: number
  /** One or two; the first goes first at every exercise. */
  readonly lifters: ReadonlyArray<Lifter>
  /** One to {@link MAX_EXERCISES}, in the order performed. */
  readonly exercises: ReadonlyArray<SessionExercise>
}

/** A load with its own unit: what {@link make} takes, so no caller has to check the units agree. */
interface LoadWithUnit {
  readonly value: number
  readonly unit: LoadUnit
}

/** One exercise of a lifter's planned workout, as the caller has it in hand. */
interface ExerciseOfPlannedWorkout {
  readonly exerciseId: string
  readonly name: string
  readonly load: LoadWithUnit
  readonly sets: number
  readonly reps: number
}

/** One lifter and the exercises of their planned workout, in its order. */
interface LifterAndPlannedExercises {
  readonly lifter: Lifter
  readonly plannedExercises: ReadonlyArray<ExerciseOfPlannedWorkout>
}

/** One lifter's load at one exercise, as a refusal names it. */
interface LifterLoad {
  readonly lifterName: string
  readonly exerciseId: string
  readonly load: LoadWithUnit
}

/** One lifter at one exercise, as a refusal names it. */
interface LifterAtExercise {
  readonly lifterName: string
  readonly exerciseId: string
}

/** Why {@link make} refuses: named cases the page can say. Nothing is rounded or converted to make a session fit. */
type NotOneSession =
  | { readonly kind: 'NoLifterOrTooMany'; readonly lifterCount: number }
  /** No lifter has an exercise, or together they have more than {@link MAX_EXERCISES}: every one of them. */
  | { readonly kind: 'NoExerciseOrTooMany'; readonly exerciseIds: ReadonlyArray<string> }
  /** The bar and the loads are not all in one unit: the bar's unit, and every load in another. */
  | {
      readonly kind: 'MixedUnits'
      readonly barUnit: LoadUnit
      readonly loads: ReadonlyArray<LifterLoad>
    }
  /** Loads the wire's halves can't carry, such as 61.25 kg: every one of them. */
  | { readonly kind: 'LoadNotInHalves'; readonly loads: ReadonlyArray<LifterLoad> }
  /** Sets, reps or a load outside its range: the first found, in the lifters' order. */
  | ({ readonly kind: 'PastACap' } & LifterAtExercise)
  /** The bar's weight is not a multiple of 0.5 from 0 to {@link MAX_LOAD}. */
  | { readonly kind: 'BarWeightNotSendable'; readonly barWeight: LoadWithUnit }

/** Whether `value` is a whole number from `min` to `max`. */
const isWholeBetween = (value: number, min: number, max: number): boolean =>
  value % 1 === 0 && value >= min && value <= max

const isInHalves = (load: number): boolean => (load * 2) % 1 === 0

const isUpToMaxLoad = (load: number): boolean => load >= 0 && load <= MAX_LOAD

/** The exercise with `exerciseId` among `plannedExercises`, or `null`. */
const plannedExerciseWithId = (
  plannedExercises: ReadonlyArray<ExerciseOfPlannedWorkout>,
  exerciseId: string
): ExerciseOfPlannedWorkout | null => {
  const withId = plannedExercises.filter(
    (plannedExercise) => plannedExercise.exerciseId === exerciseId
  )
  return withId[0] ?? null
}

/** Each exercise some lifter has, once: the first lifter's in their order, then any only a later lifter has. */
const exercisesInOrder = (
  lifters: ReadonlyArray<LifterAndPlannedExercises>
): ReadonlyArray<ExerciseOfPlannedWorkout> => {
  const inOrder: Array<ExerciseOfPlannedWorkout> = []
  lifters.forEach(({ plannedExercises }) => {
    plannedExercises.forEach((plannedExercise) => {
      if (plannedExerciseWithId(inOrder, plannedExercise.exerciseId) === null) {
        inOrder.push(plannedExercise)
      }
    })
  })
  return inOrder
}

/** Every lifter's load at every exercise of their planned workout. */
const lifterLoadsOf = (
  lifters: ReadonlyArray<LifterAndPlannedExercises>
): ReadonlyArray<LifterLoad> => {
  const loads: Array<LifterLoad> = []
  lifters.forEach(({ lifter, plannedExercises }) => {
    plannedExercises.forEach(({ exerciseId, load }) => {
      loads.push({ lifterName: lifter.name, exerciseId, load })
    })
  })
  return loads
}

/** Every lifter at every exercise where the sets, the reps or the load is outside its range. */
const lifterExercisesPastACap = (
  lifters: ReadonlyArray<LifterAndPlannedExercises>
): ReadonlyArray<LifterAtExercise> => {
  const pastACap: Array<LifterAtExercise> = []
  lifters.forEach(({ lifter, plannedExercises }) => {
    plannedExercises.forEach(({ exerciseId, load, sets, reps }) => {
      if (
        !isUpToMaxLoad(load.value) ||
        !isWholeBetween(sets, 1, MAX_SETS) ||
        !isWholeBetween(reps, 1, MAX_REPS)
      ) {
        pastACap.push({ lifterName: lifter.name, exerciseId })
      }
    })
  })
  return pastACap
}

/**
 * The session of these lifters: one list of exercises, the first lifter's in
 * their order, then any only the second has, so no caller lines two lists up
 * by position. Its unit is the one the bar and every load share.
 *
 * @returns The session, or why these planned workouts are not one
 */
const make = (inputs: {
  readonly id: string
  readonly barWeight: LoadWithUnit
  readonly lifters: ReadonlyArray<LifterAndPlannedExercises>
}): Session | NotOneSession => {
  const { id, barWeight, lifters } = inputs
  if (lifters.length < 1 || lifters.length > MAX_LIFTERS) {
    return { kind: 'NoLifterOrTooMany', lifterCount: lifters.length }
  }
  const exercises = exercisesInOrder(lifters)
  if (exercises.length < 1 || exercises.length > MAX_EXERCISES) {
    return {
      kind: 'NoExerciseOrTooMany',
      exerciseIds: exercises.map(({ exerciseId }) => exerciseId),
    }
  }
  const lifterLoads = lifterLoadsOf(lifters)
  const loadsInAnotherUnit = lifterLoads.filter(({ load }) => load.unit !== barWeight.unit)
  if (loadsInAnotherUnit.length > 0) {
    return { kind: 'MixedUnits', barUnit: barWeight.unit, loads: loadsInAnotherUnit }
  }
  const loadsNotInHalves = lifterLoads.filter(({ load }) => !isInHalves(load.value))
  if (loadsNotInHalves.length > 0) {
    return { kind: 'LoadNotInHalves', loads: loadsNotInHalves }
  }
  const [firstPastACap] = lifterExercisesPastACap(lifters)
  if (firstPastACap !== undefined) {
    return {
      kind: 'PastACap',
      lifterName: firstPastACap.lifterName,
      exerciseId: firstPastACap.exerciseId,
    }
  }
  if (!isInHalves(barWeight.value) || !isUpToMaxLoad(barWeight.value)) {
    return { kind: 'BarWeightNotSendable', barWeight }
  }
  return {
    id,
    unit: barWeight.unit,
    barWeight: barWeight.value,
    lifters: lifters.map(({ lifter }) => lifter),
    exercises: exercises.map(({ exerciseId, name }) => ({
      exerciseId,
      name,
      planned: lifters.map(({ plannedExercises }) => {
        const plannedExercise = plannedExerciseWithId(plannedExercises, exerciseId)
        return plannedExercise === null
          ? null
          : {
              load: plannedExercise.load.value,
              sets: plannedExercise.sets,
              reps: plannedExercise.reps,
            }
      }),
    })),
  }
}

const HEX_DIGITS = '0123456789abcdef'

/**
 * The id of a session, from {@link ID_BYTES} random bytes the caller drew.
 *
 * @param bytes - Each from 0 to 255
 */
const idOfBytes = (bytes: ArrayLike<number>): string => {
  let id = ''
  for (let index = 0; index < ID_BYTES; index++) {
    const byte = bytes[index] ?? 0
    id += HEX_DIGITS.charAt(byte >> 4) + HEX_DIGITS.charAt(byte & 0x0f)
  }
  return id
}

/** Whether `value` is a session's id: what {@link idOfBytes} writes. */
const isId = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]+$/.test(value) && value.length === 2 * ID_BYTES

/** The AppMessage dictionary the watch receives, keyed by `messageKeys` name. */
interface WatchMessage {
  /** {@link WIRE_BYTES} bytes, laid out as `session-wire.h` says. */
  readonly Session: ReadonlyArray<number>
}

/** The watch's `SESSION_WIRE_VERSION`. */
const WIRE_VERSION = 1

/** The watch's `SESSION_WIRE_SIZE`. */
const WIRE_BYTES = 206

/** The watch's `LoadUnit` for each unit. */
const WIRE_UNITS: Readonly<Record<LoadUnit, number>> = { '[lb_av]': 0, kg: 1 }

/** U+FFFD, written for half of a surrogate pair. */
const REPLACEMENT_CHARACTER = 0xfffd

/** The UTF-8 bytes of one character. */
const utf8BytesOf = (codePoint: number): ReadonlyArray<number> => {
  if (codePoint < 0x80) {
    return [codePoint]
  }
  if (codePoint < 0x800) {
    return [0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f)]
  }
  if (codePoint < 0x10000) {
    return [0xe0 | (codePoint >> 12), 0x80 | ((codePoint >> 6) & 0x3f), 0x80 | (codePoint & 0x3f)]
  }
  return [
    0xf0 | (codePoint >> 18),
    0x80 | ((codePoint >> 12) & 0x3f),
    0x80 | ((codePoint >> 6) & 0x3f),
    0x80 | (codePoint & 0x3f),
  ]
}

/** The characters of `text` as code points, a surrogate pair as its one character. */
const codePointsOf = (text: string): ReadonlyArray<number> => {
  const codePoints: Array<number> = []
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index)
    const next = text.charCodeAt(index + 1)
    if (unit >= 0xd800 && unit <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
      codePoints.push(0x10000 + ((unit - 0xd800) << 10) + (next - 0xdc00))
      index++
    } else if (unit >= 0xd800 && unit <= 0xdfff) {
      codePoints.push(REPLACEMENT_CHARACTER)
    } else {
      codePoints.push(unit)
    }
  }
  return codePoints
}

/**
 * A name as the watch holds it: the UTF-8 of the whole characters that fit
 * `maxBytes`, then NULs to `maxBytes + 1`. A NUL inside the name would end it
 * on the watch, so it is left out.
 */
const nameField = (name: string, maxBytes: number): ReadonlyArray<number> => {
  let bytes: ReadonlyArray<number> = []
  let cut = false
  codePointsOf(name).forEach((codePoint) => {
    const characterBytes = codePoint === 0 ? [] : utf8BytesOf(codePoint)
    cut = cut || bytes.length + characterBytes.length > maxBytes
    if (!cut) {
      bytes = bytes.concat(characterBytes)
    }
  })
  const padded = bytes.slice()
  while (padded.length < maxBytes + 1) {
    padded.push(0)
  }
  return padded
}

/** A load as the wire carries it: in halves of the unit, low byte first. */
const loadField = (load: number): ReadonlyArray<number> => {
  const halves = Math.round(load * 2)
  return [halves & 0xff, (halves >> 8) & 0xff]
}

/** The session's id as its {@link ID_BYTES} bytes. */
const idField = (id: string): ReadonlyArray<number> => {
  const bytes: Array<number> = []
  for (let index = 0; index < ID_BYTES; index++) {
    bytes.push(parseInt(id.slice(2 * index, 2 * index + 2), 16))
  }
  return bytes
}

/** What one lifter is asked for at an exercise; zeros where their planned workout lacks it. */
const plannedField = (planned: PlannedExercise | null | undefined): ReadonlyArray<number> =>
  planned === null || planned === undefined
    ? [0, 0, 0, 0]
    : loadField(planned.load).concat([planned.sets, planned.reps])

/**
 * The message the watch takes the session from: `Session`, {@link WIRE_BYTES}
 * bytes whatever the session holds, in the layout `session-wire.h` gives. The
 * watch decodes it with `session_wire_decode`, and the app's
 * `test/session-wire.test.ts` round-trips one through the other.
 */
const toWatchMessage = (session: Session): WatchMessage => {
  let bytes: ReadonlyArray<number> = [WIRE_VERSION]
    .concat(idField(session.id))
    .concat([WIRE_UNITS[session.unit]])
    .concat(loadField(session.barWeight))
    .concat([session.lifters.length, session.exercises.length])
  for (let lifterIndex = 0; lifterIndex < MAX_LIFTERS; lifterIndex++) {
    const lifter = session.lifters[lifterIndex]
    bytes = bytes.concat(nameField(lifter === undefined ? '' : lifter.name, LIFTER_NAME_BYTES))
  }
  for (let exerciseIndex = 0; exerciseIndex < MAX_EXERCISES; exerciseIndex++) {
    const exercise = session.exercises[exerciseIndex]
    bytes = bytes.concat(
      nameField(exercise === undefined ? '' : exercise.name, EXERCISE_NAME_BYTES)
    )
    for (let lifterIndex = 0; lifterIndex < MAX_LIFTERS; lifterIndex++) {
      bytes = bytes.concat(
        plannedField(exercise === undefined ? null : exercise.planned[lifterIndex])
      )
    }
  }
  return { Session: bytes }
}

export {
  EXERCISE_NAME_BYTES,
  ID_BYTES,
  idOfBytes,
  isId,
  LIFTER_NAME_BYTES,
  make,
  MAX_EXERCISES,
  MAX_LIFTERS,
  MAX_LOAD,
  MAX_REPS,
  MAX_SETS,
  toWatchMessage,
  WIRE_BYTES,
  WIRE_VERSION,
}
export type {
  ExerciseOfPlannedWorkout,
  Lifter,
  LifterAndPlannedExercises,
  LifterAtExercise,
  LifterLoad,
  LoadUnit,
  LoadWithUnit,
  NotOneSession,
  PlannedExercise,
  Session as Type,
  SessionExercise as Exercise,
  WatchMessage,
}
