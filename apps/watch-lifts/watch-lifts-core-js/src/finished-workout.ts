import * as Session from './session.ts'

/**
 * One lifter's finished workout, as the watch sends it and PebbleKit JS keeps
 * it until the settings page has written it to the lifter's record.
 *
 * @remarks
 * A namespace module — consumers speak `FinishedWorkout.Type`,
 * `FinishedWorkout.decodeWatchMessage`, `FinishedWorkout.receive`. Part of
 * the ES5 `pkjs` entry, so it imports only `Session` and uses no ES2015
 * library call.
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

/** When a set was entered on the wrist and how long it took. */
interface SetTime {
  /**
   * When its reps were entered, in seconds since the epoch: the end of a set
   * whose {@link tookSeconds} is known.
   */
  readonly enteredAt: number
  /** How long it took, over 0; `null` when the watch doesn't know. */
  readonly tookSeconds: number | null
}

/** When a warm-up before a lifter's first set at an exercise ended, and how long it took. */
interface WarmUpTime {
  /** When it was entered, its end, in seconds since the epoch. */
  readonly enteredAt: number
  /** Over 0. */
  readonly tookSeconds: number
}

/**
 * The lifter's heart rate from the workout's start, while they had the watch
 * on: a sample every {@link everySeconds}, the first at the start.
 */
interface HeartRate {
  /** Whole seconds, over 0. */
  readonly everySeconds: number
  /**
   * The samples in beats per minute, two hex digits each, `00` where there was
   * no reading. One text and not a list: the settings page is handed it in its
   * URL, where a list's commas would take three characters each.
   */
  readonly samplesHex: string
}

/** One lifter's sets as entered on the wrist. */
interface FinishedWorkout extends FinishedWorkoutId {
  /** When start was pressed, in seconds since the epoch. */
  readonly startedAt: number
  /** When the last set was entered, in seconds since the epoch. */
  readonly endedAt: number
  /**
   * The reps of each set entered, in order, one list per exercise by its
   * index in the session; empty where none was entered. As decoded it has a
   * list for each of `Session.MAX_EXERCISES`; kept, one for each exercise of
   * its session.
   */
  readonly setRepsByExerciseIndex: ReadonlyArray<ReadonlyArray<number>>
  /**
   * The time of each set in {@link setRepsByExerciseIndex}, in the same
   * places; `null` for one the watch sent no time of, as an earlier build of
   * the watchapp doesn't. Beside the reps and not one list with them, so that
   * a settings page that knows nothing of times still reads the reps.
   */
  readonly setTimesByExerciseIndex: ReadonlyArray<ReadonlyArray<SetTime | null>>
  /**
   * The lifter's warm-up at each exercise, by its index as
   * {@link setRepsByExerciseIndex} has them; `null` where they took none, its
   * time isn't known, or the watch's build sends none. Beside the reps, as the
   * times are.
   */
  readonly warmUpTimesByExerciseIndex: ReadonlyArray<WarmUpTime | null>
  /** `null` when the watch sent none: nothing was read, the other lifter wore it, or its build doesn't. */
  readonly heartRate: HeartRate | null
}

/**
 * A finished workout with its own copy of the session it indexes into, so
 * it can be written however many sessions the page has saved since.
 */
interface Waiting {
  readonly session: Session.Type
  readonly finishedWorkout: FinishedWorkout
}

/**
 * What PebbleKit JS keeps of the sessions it sent and the workouts that came
 * back: part of `PhoneSettings.Kept`, the one value it keeps in
 * `localStorage`.
 */
interface PhoneKept {
  /** The sessions a workout may still come back from. */
  readonly sent: Session.Sent
  /** The finished workouts the page has not written yet. */
  readonly waiting: ReadonlyArray<Waiting>
  /**
   * The finished workouts the page has written, of the sessions still in
   * {@link sent}: a late resend of one is answered and not kept again.
   */
  readonly written: ReadonlyArray<FinishedWorkoutId>
}

/** What is kept before the page has saved or sent any session. */
const NOTHING_KEPT: PhoneKept = { sent: [], waiting: [], written: [] }

/** What {@link receive} did with a finished workout from the watch. */
type Received =
  /**
   * Its session was in `sent`, or it was already waiting: it is in `waiting`,
   * in place of any earlier copy, and the sessions sent before its own are
   * gone from `sent`, with their `written` ids. Answer the watch once `kept`
   * is in `localStorage`.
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
  /**
   * It is not a workout of the session the phone has under its id
   * ({@link isOfSession}): the two ends hold different sessions under one
   * id. Nothing changes and the watch is not answered, as for
   * `SessionNotSent`: nothing the page could write truthfully is kept.
   */
  | { readonly kind: 'NotOfItsSession' }

/** Where each part of the watch's `FinishedWorkout` bytes starts (`finished-workout-wire.h`); the app's `test/finished-workout-wire.test.ts` holds the two together. */
const WIRE_OFFSET_SESSION_ID = 1
const WIRE_OFFSET_LIFTER_INDEX = WIRE_OFFSET_SESSION_ID + Session.ID_BYTES
const WIRE_OFFSET_STARTED_AT = WIRE_OFFSET_LIFTER_INDEX + 1
const WIRE_OFFSET_ENDED_AT = WIRE_OFFSET_STARTED_AT + 4
const WIRE_OFFSET_EXERCISES = WIRE_OFFSET_ENDED_AT + 4
/** One exercise on the wire: how many sets, then each one's reps. */
const WIRE_EXERCISE_BYTES = 1 + Session.MAX_SETS
/** Where the set times start: past the end of a message with none. */
const WIRE_OFFSET_SET_TIMES = WIRE_OFFSET_EXERCISES + Session.MAX_EXERCISES * WIRE_EXERCISE_BYTES
/** One set's time: the seconds from the start to its entry, two bytes, low byte first, then the seconds it took, 0 when the watch doesn't know. */
const WIRE_SET_TIME_BYTES = 3
const WIRE_EXERCISE_SET_TIMES_BYTES = Session.MAX_SETS * WIRE_SET_TIME_BYTES

/** Where the warm-ups start: past the end of a message with none. */
const WIRE_OFFSET_WARM_UPS =
  WIRE_OFFSET_SET_TIMES + Session.MAX_EXERCISES * WIRE_EXERCISE_SET_TIMES_BYTES
/** One warm-up: the seconds from the start to its entry, then the seconds it took, two bytes each, low byte first; all 0 for none. */
const WIRE_WARM_UP_BYTES = 4
/** What the heart rate starts with: the seconds between samples, one byte, then how many there are, two bytes, low byte first. */
const WIRE_HEART_RATE_HEADER_BYTES = 3

/** The version of the watch's message that carries no set times. */
const WIRE_VERSION_WITHOUT_SET_TIMES = 1

/** The first version of the watch's message that ends with the heart rate, with no warm-ups before it. */
const WIRE_VERSION_WITH_HEART_RATE = 3

/** The first version that has the warm-ups, the heart rate after them. */
const WIRE_VERSION_WITH_WARM_UPS = 4

/** Where the heart rate starts in a message of `version`, which has one. */
const heartRateOffsetOf = (version: number): number =>
  version >= WIRE_VERSION_WITH_WARM_UPS
    ? WIRE_OFFSET_WARM_UPS + Session.MAX_EXERCISES * WIRE_WARM_UP_BYTES
    : WIRE_OFFSET_WARM_UPS

/**
 * How long the message is in each `FINISHED_WORKOUT_WIRE_VERSION` this build
 * reads, before any heart rate sample. Version 2 is version 1 with each set's
 * time after it, version 3 is version 2 with the heart rate after that, a
 * byte more for each sample, and version 4 is version 3 with the warm-ups
 * before the heart rate. A watch not updated yet sends an earlier one.
 */
const WIRE_BYTES_BY_VERSION: Readonly<Record<number, number>> = {
  [WIRE_VERSION_WITHOUT_SET_TIMES]: WIRE_OFFSET_SET_TIMES,
  2: WIRE_OFFSET_WARM_UPS,
  [WIRE_VERSION_WITH_HEART_RATE]:
    heartRateOffsetOf(WIRE_VERSION_WITH_HEART_RATE) + WIRE_HEART_RATE_HEADER_BYTES,
  [WIRE_VERSION_WITH_WARM_UPS]:
    heartRateOffsetOf(WIRE_VERSION_WITH_WARM_UPS) + WIRE_HEART_RATE_HEADER_BYTES,
}

/** The watch's `FINISHED_WORKOUT_RECEIVED_WIRE_SIZE`. */
const RECEIVED_WIRE_BYTES = Session.ID_BYTES + 1

const isByte = (value: unknown): value is number =>
  typeof value === 'number' && value % 1 === 0 && value >= 0 && value <= 255

/** `payload` checked as bytes; `null` otherwise. */
const bytesOf = (payload: unknown): ReadonlyArray<number> | null => {
  if (!Array.isArray(payload)) {
    return null
  }
  const bytes: Array<number> = []
  for (let index = 0; index < payload.length; index++) {
    const byte: unknown = payload[index]
    if (!isByte(byte)) {
      return null
    }
    bytes.push(byte)
  }
  return bytes
}

/** The four bytes from `offset` as seconds since the epoch, low byte first. */
const secondsAt = (bytes: ReadonlyArray<number>, offset: number): number =>
  (bytes[offset] ?? 0) +
  (bytes[offset + 1] ?? 0) * 0x100 +
  (bytes[offset + 2] ?? 0) * 0x10000 +
  (bytes[offset + 3] ?? 0) * 0x1000000

/** The reps of the sets entered at the exercise whose bytes start at `offset`; `null` for more sets or reps than a session carries. */
const setRepsAt = (bytes: ReadonlyArray<number>, offset: number): ReadonlyArray<number> | null => {
  const setCount = bytes[offset] ?? 0
  if (setCount > Session.MAX_SETS) {
    return null
  }
  const setReps = bytes.slice(offset + 1, offset + 1 + setCount)
  return setReps.every((reps) => reps <= Session.MAX_REPS) ? setReps : null
}

/** The time whose bytes start at `offset`, of a set in workouts started at `startedAt`. */
const setTimeAt = (bytes: ReadonlyArray<number>, offset: number, startedAt: number): SetTime => {
  const enteredAfterSeconds = (bytes[offset] ?? 0) + (bytes[offset + 1] ?? 0) * 0x100
  const tookSeconds = bytes[offset + 2] ?? 0
  return {
    enteredAt: startedAt + enteredAfterSeconds,
    tookSeconds: tookSeconds === 0 ? null : tookSeconds,
  }
}

/** The two bytes from `offset` as a number, low byte first. */
const twoBytesAt = (bytes: ReadonlyArray<number>, offset: number): number =>
  (bytes[offset] ?? 0) + (bytes[offset + 1] ?? 0) * 0x100

/** How many heart rate samples a message says it has. */
const heartRateSampleCountOf = (bytes: ReadonlyArray<number>): number => {
  const version = bytes[0] ?? 0
  return version >= WIRE_VERSION_WITH_HEART_RATE
    ? twoBytesAt(bytes, heartRateOffsetOf(version) + 1)
    : 0
}

/** The warm-up at the exercise at `exerciseIndex` in a message of version 4 on; `null` for none. */
const warmUpTimeAt = (
  bytes: ReadonlyArray<number>,
  exerciseIndex: number,
  startedAt: number
): WarmUpTime | null => {
  const offset = WIRE_OFFSET_WARM_UPS + exerciseIndex * WIRE_WARM_UP_BYTES
  const tookSeconds = twoBytesAt(bytes, offset + 2)
  return tookSeconds === 0
    ? null
    : { enteredAt: startedAt + twoBytesAt(bytes, offset), tookSeconds }
}

/** Two hex digits. */
const hexOfByte = (byte: number): string => (byte < 0x10 ? '0' : '') + byte.toString(16)

/** The heart rate a message carries; `null` for one with no reading. */
const heartRateOf = (bytes: ReadonlyArray<number>): HeartRate | null => {
  const heartRateOffset = heartRateOffsetOf(bytes[0] ?? 0)
  const everySeconds = bytes[heartRateOffset] ?? 0
  const samples = bytes.slice(heartRateOffset + WIRE_HEART_RATE_HEADER_BYTES)
  return everySeconds > 0 && samples.some((sample) => sample > 0)
    ? { everySeconds, samplesHex: samples.map(hexOfByte).join('') }
    : null
}

/**
 * The watch's `FinishedWorkout` message decoded (`finished-workout-wire.h`),
 * with a list of reps and one of times for each of `Session.MAX_EXERCISES`.
 *
 * @param payload - The message's `FinishedWorkout` value, whatever it is
 * @returns `null` for anything but bytes this build reads: another length or
 *   version, a lifter index, set count or reps past its cap
 */
const decodeWatchMessage = (payload: unknown): FinishedWorkout | null => {
  const bytes = bytesOf(payload)
  if (
    bytes === null ||
    bytes.length - heartRateSampleCountOf(bytes) !== WIRE_BYTES_BY_VERSION[bytes[0] ?? 0] ||
    (bytes[WIRE_OFFSET_LIFTER_INDEX] ?? 0) >= Session.MAX_LIFTERS
  ) {
    return null
  }
  const startedAt = secondsAt(bytes, WIRE_OFFSET_STARTED_AT)
  const hasSetTimes = bytes[0] !== WIRE_VERSION_WITHOUT_SET_TIMES
  const hasWarmUps = (bytes[0] ?? 0) >= WIRE_VERSION_WITH_WARM_UPS
  const setRepsByExerciseIndex: Array<ReadonlyArray<number>> = []
  const setTimesByExerciseIndex: Array<ReadonlyArray<SetTime | null>> = []
  const warmUpTimesByExerciseIndex: Array<WarmUpTime | null> = []
  for (let exerciseIndex = 0; exerciseIndex < Session.MAX_EXERCISES; exerciseIndex++) {
    const setReps = setRepsAt(bytes, WIRE_OFFSET_EXERCISES + exerciseIndex * WIRE_EXERCISE_BYTES)
    if (setReps === null) {
      return null
    }
    setRepsByExerciseIndex.push(setReps)
    const exerciseSetTimesOffset =
      WIRE_OFFSET_SET_TIMES + exerciseIndex * WIRE_EXERCISE_SET_TIMES_BYTES
    setTimesByExerciseIndex.push(
      setReps.map((_, setIndex) =>
        hasSetTimes
          ? setTimeAt(bytes, exerciseSetTimesOffset + setIndex * WIRE_SET_TIME_BYTES, startedAt)
          : null
      )
    )
    warmUpTimesByExerciseIndex.push(
      hasWarmUps ? warmUpTimeAt(bytes, exerciseIndex, startedAt) : null
    )
  }
  return {
    sessionId: Session.idOfBytes(bytes.slice(WIRE_OFFSET_SESSION_ID, WIRE_OFFSET_LIFTER_INDEX)),
    lifterIndex: bytes[WIRE_OFFSET_LIFTER_INDEX] ?? 0,
    startedAt,
    endedAt: secondsAt(bytes, WIRE_OFFSET_ENDED_AT),
    setRepsByExerciseIndex,
    setTimesByExerciseIndex,
    warmUpTimesByExerciseIndex,
    heartRate: heartRateOf(bytes),
  }
}

/** Whether `finishedWorkoutId` is `id`, whatever else either holds. */
const hasId = (finishedWorkoutId: FinishedWorkoutId, id: FinishedWorkoutId): boolean =>
  finishedWorkoutId.sessionId === id.sessionId && finishedWorkoutId.lifterIndex === id.lifterIndex

/** The session `finishedWorkout` was performed in, as far as the phone still has it; `null` otherwise. */
const sessionOfWorkout = (
  kept: PhoneKept,
  finishedWorkout: FinishedWorkout
): Session.Type | null => {
  const waitingOfSession = kept.waiting.filter(
    ({ session }) => session.id === finishedWorkout.sessionId
  )
  const [firstWaiting] = waitingOfSession
  return firstWaiting === undefined
    ? Session.sentWithId(kept.sent, finishedWorkout.sessionId)
    : firstWaiting.session
}

/**
 * Whether `finishedWorkout` is one `session` could have been finished as:
 * its lifter is one of the session's, and at each exercise the lifter
 * entered no more sets than they were asked for, and none where their planned
 * workout lacks the exercise or the session has no such exercise. The watch
 * enters nothing past these, so anything past them was entered against another
 * session. A set can be of more reps than asked for, up to `Session.MAX_REPS`.
 */
const isOfSession = (session: Session.Type, finishedWorkout: FinishedWorkout): boolean => {
  if (finishedWorkout.lifterIndex >= session.lifters.length) {
    return false
  }
  return finishedWorkout.setRepsByExerciseIndex.every((setReps, exerciseIndex) => {
    const planned = session.exercises[exerciseIndex]?.planned[finishedWorkout.lifterIndex] ?? null
    if (planned === null) {
      return setReps.length === 0
    }
    return setReps.length <= planned.sets && setReps.every((reps) => reps <= Session.MAX_REPS)
  })
}

/** `sent` from the session with `sessionId` on; all of it when none has that id. */
const sentFrom = (sent: Session.Sent, sessionId: string): Session.Sent => {
  for (let index = 0; index < sent.length; index++) {
    if (sent[index]?.id === sessionId) {
      return sent.slice(index)
    }
  }
  return sent
}

/** The ids among `written` of workouts whose session is still in `sent`. */
const writtenOfSent = (
  written: ReadonlyArray<FinishedWorkoutId>,
  sent: Session.Sent
): ReadonlyArray<FinishedWorkoutId> =>
  written.filter(({ sessionId }) => Session.sentWithId(sent, sessionId) !== null)

/**
 * What to do with a finished workout the watch sent, and what the phone
 * keeps afterwards.
 *
 * @param finishedWorkout - As {@link decodeWatchMessage} returns it
 */
const receive = (kept: PhoneKept, finishedWorkout: FinishedWorkout): Received => {
  if (kept.written.some((written) => hasId(written, finishedWorkout))) {
    return { kind: 'AlreadyWritten' }
  }
  const session = sessionOfWorkout(kept, finishedWorkout)
  if (session === null) {
    return { kind: 'SessionNotSent' }
  }
  if (!isOfSession(session, finishedWorkout)) {
    return { kind: 'NotOfItsSession' }
  }
  const sent = sentFrom(kept.sent, session.id)
  const waiting: Waiting = {
    session,
    finishedWorkout: {
      sessionId: finishedWorkout.sessionId,
      lifterIndex: finishedWorkout.lifterIndex,
      startedAt: finishedWorkout.startedAt,
      endedAt: finishedWorkout.endedAt,
      setRepsByExerciseIndex: finishedWorkout.setRepsByExerciseIndex.slice(
        0,
        session.exercises.length
      ),
      setTimesByExerciseIndex: finishedWorkout.setTimesByExerciseIndex.slice(
        0,
        session.exercises.length
      ),
      warmUpTimesByExerciseIndex: finishedWorkout.warmUpTimesByExerciseIndex.slice(
        0,
        session.exercises.length
      ),
      heartRate: finishedWorkout.heartRate,
    },
  }
  return {
    kind: 'Kept',
    kept: {
      sent,
      waiting: kept.waiting
        .filter((earlier) => !hasId(earlier.finishedWorkout, finishedWorkout))
        .concat([waiting]),
      written: writtenOfSent(kept.written, sent),
    },
  }
}

/** The AppMessage dictionary that answers the watch, keyed by `messageKeys` name. */
interface ReceivedMessage {
  /** {@link RECEIVED_WIRE_BYTES} bytes: the session's id, then the lifter's index. */
  readonly FinishedWorkoutReceived: ReadonlyArray<number>
}

/** The answer that lets the watch stop sending a workout: sent only once {@link receive}'s `kept` is in `localStorage`. */
const toReceivedMessage = (finishedWorkoutId: FinishedWorkoutId): ReceivedMessage => ({
  FinishedWorkoutReceived: Session.bytesOfId(finishedWorkoutId.sessionId).concat([
    finishedWorkoutId.lifterIndex,
  ]),
})

/** `kept` once the page has written a waiting workout, or the user had it removed there: out of `waiting`, into `written` while its session is in `sent`. */
const markWritten = (kept: PhoneKept, written: FinishedWorkoutId): PhoneKept => ({
  sent: kept.sent,
  waiting: kept.waiting.filter(({ finishedWorkout }) => !hasId(finishedWorkout, written)),
  written: writtenOfSent(
    kept.written.filter((earlier) => !hasId(earlier, written)).concat([idOf(written)]),
    kept.sent
  ),
})

/**
 * Whether the phone holds a finished workout of the session with
 * `sessionId`, waiting or written: the watch has finished that session, so
 * the phone stops sending it.
 */
const holdsWorkoutOfSession = (kept: PhoneKept, sessionId: string): boolean =>
  kept.waiting.some(({ finishedWorkout }) => finishedWorkout.sessionId === sessionId) ||
  kept.written.some((written) => written.sessionId === sessionId)

const isObject = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isWholeFrom0 = (value: unknown): value is number =>
  typeof value === 'number' && value % 1 === 0 && value >= 0

/** `value` checked as a list; throws otherwise. */
const decodeList = (value: unknown, what: string): ReadonlyArray<unknown> => {
  if (!Array.isArray(value)) {
    throw new Error(`${what} must be a list`)
  }
  return value
}

/** `value` checked as a finished workout's id; throws otherwise. */
const decodeId = (value: unknown, what: string): FinishedWorkoutId => {
  if (!isObject(value) || !('sessionId' in value) || !('lifterIndex' in value)) {
    throw new Error(`${what} must hold a sessionId and a lifterIndex`)
  }
  const { sessionId, lifterIndex } = value
  if (!Session.isId(sessionId) || !isWholeFrom0(lifterIndex)) {
    throw new Error(`${what} must name a session's id and a lifter's index`)
  }
  return { sessionId, lifterIndex }
}

/** `value` checked as the reps of the sets entered at one exercise; throws otherwise. */
const decodeSetReps = (value: unknown, what: string): ReadonlyArray<number> => {
  const setReps: Array<number> = []
  decodeList(value, what).forEach((reps) => {
    if (!isWholeFrom0(reps)) {
      throw new Error(`${what} must hold whole numbers of reps`)
    }
    setReps.push(reps)
  })
  return setReps
}

/** The item of `list` at `index`; `undefined` when `list` is no list or is shorter. */
const itemAt = (list: unknown, index: number): unknown =>
  Array.isArray(list) ? list[index] : undefined

/** `value` as a set's time; `null` when it is not one. */
const setTimeOf = (value: unknown): SetTime | null => {
  if (!isObject(value) || !('enteredAt' in value) || !('tookSeconds' in value)) {
    return null
  }
  const { enteredAt, tookSeconds } = value
  if (!isWholeFrom0(enteredAt)) {
    return null
  }
  if (tookSeconds === null) {
    return { enteredAt, tookSeconds }
  }
  return isWholeFrom0(tookSeconds) && tookSeconds > 0 ? { enteredAt, tookSeconds } : null
}

/**
 * The time of each set in `setRepsByExerciseIndex`, read from
 * `setTimesByExerciseIndex`: `null` where that has none, as all of a workout
 * kept by a build that kept no times. A time that can't be read is `null` too
 * and never costs the reps, which may be their only copy.
 */
const setTimesOfSets = (
  setRepsByExerciseIndex: FinishedWorkout['setRepsByExerciseIndex'],
  setTimesByExerciseIndex: unknown
): FinishedWorkout['setTimesByExerciseIndex'] =>
  setRepsByExerciseIndex.map((setReps, exerciseIndex) =>
    setReps.map((_, setIndex) =>
      setTimeOf(itemAt(itemAt(setTimesByExerciseIndex, exerciseIndex), setIndex))
    )
  )

/** `value` as a warm-up's time; `null` when it is not one. */
const warmUpTimeOf = (value: unknown): WarmUpTime | null => {
  if (!isObject(value) || !('enteredAt' in value) || !('tookSeconds' in value)) {
    return null
  }
  const { enteredAt, tookSeconds } = value
  return isWholeFrom0(enteredAt) && isWholeFrom0(tookSeconds) && tookSeconds > 0
    ? { enteredAt, tookSeconds }
    : null
}

/**
 * The warm-up at each exercise of `setRepsByExerciseIndex`, read from
 * `warmUpTimesByExerciseIndex`: `null` where that has none, as all of a
 * workout kept by a build that kept no warm-ups. One that can't be read is
 * `null` too and never costs the reps.
 */
const warmUpTimesOfExercises = (
  setRepsByExerciseIndex: FinishedWorkout['setRepsByExerciseIndex'],
  warmUpTimesByExerciseIndex: unknown
): FinishedWorkout['warmUpTimesByExerciseIndex'] =>
  setRepsByExerciseIndex.map((_, exerciseIndex) =>
    warmUpTimeOf(itemAt(warmUpTimesByExerciseIndex, exerciseIndex))
  )

/**
 * `value` as a workout's heart rate; `null` when it is not one, as in a
 * workout kept by a build that kept none. It never costs the reps, which may
 * be their only copy.
 */
const heartRateIn = (value: unknown): HeartRate | null => {
  if (!isObject(value) || !('everySeconds' in value) || !('samplesHex' in value)) {
    return null
  }
  const { everySeconds, samplesHex } = value
  return isWholeFrom0(everySeconds) &&
    everySeconds > 0 &&
    typeof samplesHex === 'string' &&
    /^([0-9a-f]{2})+$/.test(samplesHex)
    ? { everySeconds, samplesHex }
    : null
}

/** `value` checked as a finished workout; throws otherwise. */
const decodeFinishedWorkout = (value: unknown, what: string): FinishedWorkout => {
  const id = decodeId(value, what)
  if (
    !isObject(value) ||
    !('startedAt' in value) ||
    !('endedAt' in value) ||
    !('setRepsByExerciseIndex' in value)
  ) {
    throw new Error(`${what} must hold startedAt, endedAt and setRepsByExerciseIndex`)
  }
  const { startedAt, endedAt } = value
  if (!isWholeFrom0(startedAt) || !isWholeFrom0(endedAt)) {
    throw new Error(`${what} must start and end at whole seconds`)
  }
  const setRepsByExerciseIndex = decodeList(
    value.setRepsByExerciseIndex,
    `${what}.setRepsByExerciseIndex`
  ).map((setReps, exerciseIndex) =>
    decodeSetReps(setReps, `${what}.setRepsByExerciseIndex[${exerciseIndex}]`)
  )
  return {
    sessionId: id.sessionId,
    lifterIndex: id.lifterIndex,
    startedAt,
    endedAt,
    setRepsByExerciseIndex,
    setTimesByExerciseIndex: setTimesOfSets(
      setRepsByExerciseIndex,
      'setTimesByExerciseIndex' in value ? value.setTimesByExerciseIndex : undefined
    ),
    warmUpTimesByExerciseIndex: warmUpTimesOfExercises(
      setRepsByExerciseIndex,
      'warmUpTimesByExerciseIndex' in value ? value.warmUpTimesByExerciseIndex : undefined
    ),
    heartRate: heartRateIn('heartRate' in value ? value.heartRate : undefined),
  }
}

/** The samples of `heartRate`, in beats per minute; `null` for each with no reading. */
const heartRateSamplesOf = ({ samplesHex }: HeartRate): ReadonlyArray<number | null> => {
  const samples: Array<number | null> = []
  for (let offset = 0; offset < samplesHex.length; offset += 2) {
    const beatsPerMinute = parseInt(samplesHex.slice(offset, offset + 2), 16)
    samples.push(beatsPerMinute === 0 ? null : beatsPerMinute)
  }
  return samples
}

/** `value` checked as a waiting workout, one of its own session ({@link isOfSession}); throws otherwise. */
const decodeWaiting = (value: unknown, what: string): Waiting => {
  if (!isObject(value) || !('session' in value) || !('finishedWorkout' in value)) {
    throw new Error(`${what} must hold a session and a finishedWorkout`)
  }
  const waiting: Waiting = {
    session: Session.decode(value.session),
    finishedWorkout: decodeFinishedWorkout(value.finishedWorkout, `${what}.finishedWorkout`),
  }
  if (
    waiting.finishedWorkout.sessionId !== waiting.session.id ||
    !isOfSession(waiting.session, waiting.finishedWorkout)
  ) {
    throw new Error(`${what}.finishedWorkout must be a workout of its session`)
  }
  return waiting
}

/** What a stored record gave of {@link PhoneKept}: every item that decodes, and which did not. */
interface DecodedKept {
  readonly kept: PhoneKept
  /** Each part left out, as `waiting[1]` or `sent`; empty when all of it decoded. */
  readonly undecodable: ReadonlyArray<string>
}

/**
 * The items of the list `fields` hold under `name`, each decoded with
 * `decodeItem`, which throws on one it can't read. An item that throws is
 * left out and named in `undecodable`, as the whole list is when it is no
 * list.
 */
const decodeItems = <Item>(
  fields: object,
  name: string,
  decodeItem: (value: unknown, what: string) => Item,
  undecodable: Array<string>
): ReadonlyArray<Item> => {
  const list: unknown = Object.getOwnPropertyDescriptor(fields, name)?.value
  if (!Array.isArray(list)) {
    undecodable.push(name)
    return []
  }
  const items: Array<Item> = []
  for (let index = 0; index < list.length; index++) {
    const what = `${name}[${index}]`
    try {
      items.push(decodeItem(list[index], what))
    } catch {
      undecodable.push(what)
    }
  }
  return items
}

/**
 * `fields`, a stored record as JSON gives it back, read as {@link PhoneKept}
 * item by item: a session or a workout this build can't read costs only
 * itself, never the workouts beside it.
 */
const decodeKept = (fields: object): DecodedKept => {
  const undecodable: Array<string> = []
  const kept: PhoneKept = {
    sent: decodeItems(fields, 'sent', (session) => Session.decode(session), undecodable),
    waiting: decodeItems(fields, 'waiting', decodeWaiting, undecodable),
    written: decodeItems(fields, 'written', decodeId, undecodable),
  }
  return { kept, undecodable }
}

/** The waiting workouts a list of them gave: every one that decodes, and which did not. */
interface DecodedWaiting {
  readonly waiting: ReadonlyArray<Waiting>
  /** Each one left out, as `waiting[1]`, or `waiting` for a value that is no list; empty when all decoded. */
  readonly undecodable: ReadonlyArray<string>
}

/** The JSON of `waiting`, which {@link decodeWaitingJson} reads: how PebbleKit JS hands the page the workouts to write. */
const toWaitingJson = (waiting: ReadonlyArray<Waiting>): string => JSON.stringify(waiting)

/** {@link toWaitingJson}'s text read one workout at a time, as {@link decodeKept} reads a stored record. Never throws. */
const decodeWaitingJson = (json: string): DecodedWaiting => {
  const undecodable: Array<string> = []
  let waiting: unknown
  try {
    waiting = JSON.parse(json)
  } catch {
    return { waiting: [], undecodable: ['waiting'] }
  }
  return { waiting: decodeItems({ waiting }, 'waiting', decodeWaiting, undecodable), undecodable }
}

/** `value` checked as the ids of finished workouts; throws otherwise. */
const decodeIds = (value: unknown, what: string): ReadonlyArray<FinishedWorkoutId> =>
  decodeList(value, what).map((id, index) => decodeId(id, `${what}[${index}]`))

/** The id of `finishedWorkout` alone. */
const idOf = (finishedWorkout: FinishedWorkoutId): FinishedWorkoutId => ({
  sessionId: finishedWorkout.sessionId,
  lifterIndex: finishedWorkout.lifterIndex,
})

/**
 * The session to send when the watchapp starts: the last the page saved or
 * sent, unless a finished workout of it has come back, when the watch has
 * finished it. `null` then, and before the page has saved or sent any.
 */
const sessionToSend = (kept: PhoneKept): Session.Type | null => {
  const session = Session.lastSent(kept.sent)
  return session === null || holdsWorkoutOfSession(kept, session.id) ? null : session
}

export {
  decodeIds,
  decodeKept,
  decodeWaitingJson,
  decodeWatchMessage,
  hasId,
  heartRateSamplesOf,
  holdsWorkoutOfSession,
  idOf,
  isOfSession,
  markWritten,
  NOTHING_KEPT,
  receive,
  RECEIVED_WIRE_BYTES,
  sessionToSend,
  toReceivedMessage,
  toWaitingJson,
  WIRE_BYTES_BY_VERSION,
}
export type {
  DecodedKept,
  DecodedWaiting,
  FinishedWorkout as Type,
  FinishedWorkoutId as Id,
  HeartRate,
  PhoneKept,
  Received,
  ReceivedMessage,
  SetTime,
  Waiting,
  WarmUpTime,
}
