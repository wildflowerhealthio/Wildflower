import { Session } from '@wildflowerhealthio/watch-lifts-core-js/pkjs'
import * as fc from 'fast-check'

// The model the properties hold workouts.c and workout-log.c to: the entries in
// the order made, the exercise chosen, who has the watch on and the set under
// way, the turn rule over them, written from the README's wording, and what
// each press changes.

/** When the scenarios press start, in seconds since the epoch. */
const STARTED_AT = 1_800_000_000

type ModelEntry =
  | {
      readonly kind: 'set'
      readonly exercise: number
      readonly lifter: number
      readonly reps: number
      readonly enteredAfterSeconds: number
      /** 0 when it is not known. */
      readonly tookSeconds: number
      readonly wearer: 'not-known' | 'its-lifter' | 'the-other'
    }
  | {
      readonly kind: 'sit-out'
      readonly exercise: number
      readonly lifter: number
      readonly enteredAfterSeconds: number
    }

interface ModelWorkouts {
  /** In the order made. */
  readonly entries: ReadonlyArray<ModelEntry>
  readonly chosenExercise: number | null
  readonly wearer: number
  /** The set under way; null when none is. */
  readonly startedSet: { readonly lifter: number; readonly at: number } | null
}

interface ModelTurn {
  readonly exercise: number
  readonly lifter: number
  readonly set: number
}

/** The driver starts the workouts with the watch on the first lifter. */
const NOTHING_ENTERED: ModelWorkouts = {
  entries: [],
  chosenExercise: null,
  wearer: 0,
  startedSet: null,
}

const plannedAt = (
  session: Session.Type,
  exercise: number,
  lifter: number
): Session.PlannedExercise | null => session.exercises[exercise]?.planned[lifter] ?? null

const enteredSetCount = (
  entries: ReadonlyArray<ModelEntry>,
  exercise: number,
  lifter: number
): number =>
  entries.filter(
    (entry) => entry.kind === 'set' && entry.exercise === exercise && entry.lifter === lifter
  ).length

const hasSetsLeft = (
  session: Session.Type,
  entries: ReadonlyArray<ModelEntry>,
  exercise: number,
  lifter: number
): boolean =>
  enteredSetCount(entries, exercise, lifter) < (plannedAt(session, exercise, lifter)?.sets ?? 0) &&
  !entries.some(
    (entry) => entry.kind === 'sit-out' && entry.exercise === exercise && entry.lifter === lifter
  )

/** Whoever made the first set at `exercise`; null before there is one. */
const wentFirstAt = (entries: ReadonlyArray<ModelEntry>, exercise: number): number | null =>
  entries.find((entry) => entry.kind === 'set' && entry.exercise === exercise)?.lifter ?? null

/** Whose turn it is at `exercise` with as many sets entered by each: whoever went first there, else at the exercise done last, else the first lifter. */
const lifterOnATie = (entries: ReadonlyArray<ModelEntry>, exercise: number): number => {
  const doneLast = entries.findLast(({ kind }) => kind === 'set')?.exercise
  return (
    wentFirstAt(entries, exercise) ??
    (doneLast === undefined ? null : wentFirstAt(entries, doneLast)) ??
    0
  )
}

/** At the first of `exercises` at which some lifter has sets left, the lifter with the fewest entered, or on a tie `lifterOnATie`. */
const turnAtFirstOf = (
  exercises: ReadonlyArray<number>,
  session: Session.Type,
  entries: ReadonlyArray<ModelEntry>
): ModelTurn | null => {
  for (const exercise of exercises) {
    const onATie = lifterOnATie(entries, exercise)
    const turns = [...session.lifters.keys()]
      .filter((lifter) => hasSetsLeft(session, entries, exercise, lifter))
      .map((lifter) => ({ exercise, lifter, set: enteredSetCount(entries, exercise, lifter) }))
      .toSorted(
        (one, other) =>
          one.set - other.set || Number(other.lifter === onATie) - Number(one.lifter === onATie)
      )
    if (turns[0] !== undefined) {
      return turns[0]
    }
  }
  return null
}

/** The turn with no exercise chosen: at the first exercise in the session's order at which some lifter has sets left. */
const turnInSessionOrder = (
  session: Session.Type,
  entries: ReadonlyArray<ModelEntry>
): ModelTurn | null => turnAtFirstOf([...session.exercises.keys()], session, entries)

/** The turn: the set under way's, or at the chosen exercise while some lifter has sets left there. */
const modelTurn = (
  session: Session.Type,
  { entries, chosenExercise, startedSet }: ModelWorkouts
): ModelTurn | null => {
  const turn =
    (chosenExercise === null ? null : turnAtFirstOf([chosenExercise], session, entries)) ??
    turnInSessionOrder(session, entries)
  return turn === null || startedSet === null
    ? turn
    : {
        exercise: turn.exercise,
        lifter: startedSet.lifter,
        set: enteredSetCount(entries, turn.exercise, startedSet.lifter),
      }
}

/** The exercise the lifters are doing: the turn's, when it is the chosen one or the last entry's. */
const exerciseUnderWay = (session: Session.Type, workouts: ModelWorkouts): number | null => {
  const exercise = modelTurn(session, workouts)?.exercise ?? null
  return exercise === workouts.chosenExercise || exercise === workouts.entries.at(-1)?.exercise
    ? exercise
    : null
}

/** Which of its lifter's sets at the exercise the entry at `index` is, from 0. */
const setNumberOf = (entries: ReadonlyArray<ModelEntry>, index: number): number => {
  const entry = entries[index]
  return entry === undefined
    ? 0
    : enteredSetCount(entries.slice(0, index), entry.exercise, entry.lifter)
}

/** Something a lifter does at the watch, whatever the turn is when they do it. */
type Press =
  | { readonly kind: 'enter'; readonly repsShort: number; readonly secondsLater: number }
  | { readonly kind: 'sit-out'; readonly lifterSeed: number; readonly secondsLater: number }
  | { readonly kind: 'take-back' }
  | { readonly kind: 'take-back-entry'; readonly entrySeed: number }
  | { readonly kind: 'change-reps'; readonly entrySeed: number; readonly repsShort: number }
  | { readonly kind: 'choose'; readonly exerciseSeed: number }
  | {
      readonly kind: 'start-set'
      /** Whose set, or whoever's turn it is. */
      readonly lifterSeed: number | null
      readonly secondsLater: number
    }
  | { readonly kind: 'cancel-set-start' }
  | { readonly kind: 'change-wearer'; readonly lifterSeed: number }

/** The same second as the press before, a clock set back, or up to a long rest later. */
const secondsLaterArbitrary = fc.oneof(
  { weight: 1, arbitrary: fc.constant(0) },
  { weight: 1, arbitrary: fc.integer({ min: -30, max: -1 }) },
  { weight: 6, arbitrary: fc.integer({ min: 1, max: 400 }) }
)

/** Most sets are of the reps asked for; some fall short, and some, negative here, go past them. */
const repsShortArbitrary = fc.oneof(
  { weight: 3, arbitrary: fc.constant(0) },
  { weight: 1, arbitrary: fc.integer({ min: 1, max: Session.MAX_REPS }) },
  { weight: 1, arbitrary: fc.integer({ min: -Session.MAX_REPS, max: -1 }) }
)

/** The reps of a set `repsShort` of `repsAskedFor`, within what a set can be. */
const repsEntered = (repsAskedFor: number, repsShort: number): number =>
  Math.min(Session.MAX_REPS, Math.max(0, repsAskedFor - repsShort))

const enterArbitrary: fc.Arbitrary<Press> = fc.record({
  kind: fc.constant('enter' as const),
  repsShort: repsShortArbitrary,
  secondsLater: secondsLaterArbitrary,
})

const sitOutArbitrary: fc.Arbitrary<Press> = fc.record({
  kind: fc.constant('sit-out' as const),
  lifterSeed: fc.nat(),
  secondsLater: secondsLaterArbitrary,
})

/** Sets and sit-outs entered, no exercise chosen. */
const entryPressesArbitrary = fc.array(
  fc.oneof({ weight: 8, arbitrary: enterArbitrary }, { weight: 1, arbitrary: sitOutArbitrary }),
  { maxLength: 60 }
)

/** Entries and the latest of them taken back, no exercise chosen. */
const pressesWithNoChoiceArbitrary = fc.array(
  fc.oneof(
    { weight: 8, arbitrary: enterArbitrary },
    { weight: 1, arbitrary: sitOutArbitrary },
    { weight: 2, arbitrary: fc.constant<Press>({ kind: 'take-back' }) }
  ),
  { maxLength: 60 }
)

/** An entry, or a change to the entries or the exercise under way. */
const pressArbitrary: fc.Arbitrary<Press> = fc.oneof(
  { weight: 12, arbitrary: enterArbitrary },
  { weight: 1, arbitrary: sitOutArbitrary },
  { weight: 1, arbitrary: fc.constant<Press>({ kind: 'take-back' }) },
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant('take-back-entry' as const), entrySeed: fc.nat() }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('change-reps' as const),
      entrySeed: fc.nat(),
      repsShort: repsShortArbitrary,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant('choose' as const), exerciseSeed: fc.nat() }),
  }
)

/** Everything the lifters can do to workouts under way but start a set, so none is under way after them. */
const pressesArbitrary: fc.Arbitrary<ReadonlyArray<Press>> = fc.array(pressArbitrary, {
  maxLength: 60,
})

/** The same with sets started, some cancelled and one maybe under way at the end, and the watch changing hands. */
const pressesWithSetsStartedArbitrary: fc.Arbitrary<ReadonlyArray<Press>> = fc.array(
  fc.oneof(
    { weight: 18, arbitrary: pressArbitrary },
    {
      weight: 10,
      arbitrary: fc.record({
        kind: fc.constant('start-set' as const),
        lifterSeed: fc.option(fc.nat()),
        secondsLater: secondsLaterArbitrary,
      }),
    },
    { weight: 2, arbitrary: fc.constant<Press>({ kind: 'cancel-set-start' }) },
    {
      weight: 2,
      arbitrary: fc.record({ kind: fc.constant('change-wearer' as const), lifterSeed: fc.nat() }),
    }
  ),
  { maxLength: 60 }
)

/** The driver step that takes back the entry at `index`. */
const takeBackStep = (entries: ReadonlyArray<ModelEntry>, index: number, now: number): string => {
  const entry = entries[index]
  if (entry === undefined) {
    return `take-back-set 0 0 0 0 ${now}`
  }
  return entry.kind === 'sit-out'
    ? `take-back-sit-out ${entry.exercise} ${entry.lifter} ${entry.enteredAfterSeconds} ${now}`
    : `take-back-set ${entry.exercise} ${entry.lifter} ${setNumberOf(entries, index)} ${entry.enteredAfterSeconds} ${now}`
}

/** `workouts` without the entry at `index`: the latest gives its exercise back the turn, as does any while no exercise is under way, and an earlier one leaves the exercise under way. */
const withoutEntry = (
  session: Session.Type,
  workouts: ModelWorkouts,
  index: number
): ModelWorkouts => {
  const isLatest = index === workouts.entries.length - 1
  const exercise = workouts.entries[index]?.exercise ?? null
  return {
    ...workouts,
    entries: workouts.entries.toSpliced(index, 1),
    chosenExercise: isLatest ? exercise : (exerciseUnderWay(session, workouts) ?? exercise),
  }
}

/** A press as the driver makes it, and what it does to the workouts. */
interface PlayedPress {
  readonly step: string
  /** What workouts.c should answer it with. */
  readonly answer: string
  /** The model's workouts once it is made. */
  readonly workouts: ModelWorkouts
}

/**
 * How long the set under way, ended at `now` and entered at
 * `enteredAfterSeconds`, is kept as having taken: 0, not known, under 5 seconds
 * or over 255, and when a clock set back moved its entry or put its start
 * before the last set's entry or the workouts' start.
 */
const tookSecondsOf = (
  { entries, startedSet }: ModelWorkouts,
  enteredAfterSeconds: number,
  now: number
): number => {
  if (startedSet === null || enteredAfterSeconds !== now - STARTED_AT) {
    return 0
  }
  const lastSetAfterSeconds =
    entries.findLast(({ kind }) => kind === 'set')?.enteredAfterSeconds ?? 0
  const seconds = now - startedSet.at
  return startedSet.at - STARTED_AT >= lastSetAfterSeconds && seconds >= 5 && seconds <= 255
    ? seconds
    : 0
}

const wearerOf = (
  { wearer, startedSet }: ModelWorkouts,
  lifter: number
): 'not-known' | 'its-lifter' | 'the-other' => {
  if (startedSet === null) {
    return 'not-known'
  }
  return wearer === lifter ? 'its-lifter' : 'the-other'
}

/** The presses that change something other than the set under way: refused while one is. */
const KINDS_REFUSED_DURING_A_SET: ReadonlyArray<Press['kind']> = [
  'take-back',
  'take-back-entry',
  'change-reps',
  'choose',
  'change-wearer',
]

/** `press`, made at `now` on `workouts` under way. */
const playPress = (
  session: Session.Type,
  workouts: ModelWorkouts,
  press: Press,
  now: number
): PlayedPress => {
  const played = playPressWithNoSetUnderWay(session, workouts, press, now)
  return workouts.startedSet !== null && KINDS_REFUSED_DURING_A_SET.includes(press.kind)
    ? { step: played.step, answer: 'refused', workouts }
    : played
}

/** The same but for what a set under way refuses. */
const playPressWithNoSetUnderWay = (
  session: Session.Type,
  workouts: ModelWorkouts,
  press: Press,
  now: number
): PlayedPress => {
  const { entries } = workouts
  const turn = modelTurn(session, workouts)
  const enteredAfterSeconds = Math.max(
    0,
    now - STARTED_AT,
    (entries.at(-1)?.enteredAfterSeconds ?? -1) + 1
  )
  switch (press.kind) {
    case 'enter': {
      const repsAskedFor =
        turn === null ? 0 : (plannedAt(session, turn.exercise, turn.lifter)?.reps ?? 0)
      const reps = repsEntered(repsAskedFor, press.repsShort)
      const step = `enter ${reps} ${now}`
      if (turn === null) {
        return { step, answer: 'refused', workouts }
      }
      const { exercise, lifter } = turn
      const entered: ModelEntry = {
        kind: 'set',
        exercise,
        lifter,
        reps,
        enteredAfterSeconds,
        tookSeconds: tookSecondsOf(workouts, enteredAfterSeconds, now),
        wearer: wearerOf(workouts, lifter),
      }
      return {
        step,
        answer: 'entered',
        workouts: { ...workouts, entries: [...entries, entered], startedSet: null },
      }
    }
    case 'sit-out': {
      const lifter = press.lifterSeed % session.lifters.length
      const step = `sit-out ${lifter} ${now}`
      if (turn === null || !hasSetsLeft(session, entries, turn.exercise, lifter)) {
        return { step, answer: 'refused', workouts }
      }
      const { exercise } = turn
      const satOut: ModelEntry = { kind: 'sit-out', exercise, lifter, enteredAfterSeconds }
      const startedSet = lifter === turn.lifter ? null : workouts.startedSet
      return {
        step,
        answer: 'sat-out',
        workouts: { ...workouts, entries: [...entries, satOut], startedSet },
      }
    }
    case 'take-back':
      return entries.length === 0
        ? { step: 'take-back', answer: 'refused', workouts }
        : {
            step: 'take-back',
            answer: 'taken-back',
            workouts: withoutEntry(session, workouts, entries.length - 1),
          }
    case 'take-back-entry': {
      const index = entries.length === 0 ? 0 : press.entrySeed % entries.length
      const step = takeBackStep(entries, index, now)
      return entries.length === 0
        ? { step, answer: 'refused', workouts }
        : { step, answer: 'taken-back', workouts: withoutEntry(session, workouts, index) }
    }
    case 'change-reps': {
      const index = entries.length === 0 ? 0 : press.entrySeed % entries.length
      const entry = entries[index]
      if (entry === undefined || entry.kind === 'sit-out') {
        const {
          exercise,
          lifter,
          enteredAfterSeconds: satOutAfterSeconds,
        } = entry ?? { exercise: 0, lifter: 0, enteredAfterSeconds: 0 }
        return {
          step: `change-reps-of-sit-out ${exercise} ${lifter} ${satOutAfterSeconds} 0 ${now}`,
          answer: 'refused',
          workouts,
        }
      }
      const { exercise, lifter } = entry
      const repsAskedFor = plannedAt(session, exercise, lifter)?.reps ?? 0
      const reps = repsEntered(repsAskedFor, press.repsShort)
      return {
        step: `change-reps ${exercise} ${lifter} ${setNumberOf(entries, index)} ${entry.enteredAfterSeconds} ${reps} ${now}`,
        answer: 'changed',
        workouts: { ...workouts, entries: entries.with(index, { ...entry, reps }) },
      }
    }
    case 'start-set': {
      const lifter =
        press.lifterSeed === null ? (turn?.lifter ?? 0) : press.lifterSeed % session.lifters.length
      const step = press.lifterSeed === null ? `start-set ${now}` : `start-set-of ${lifter} ${now}`
      return turn === null ||
        workouts.startedSet !== null ||
        !hasSetsLeft(session, entries, turn.exercise, lifter)
        ? { step, answer: 'refused', workouts }
        : {
            step,
            answer: 'set-started',
            workouts: { ...workouts, startedSet: { lifter, at: now } },
          }
    }
    case 'cancel-set-start':
      return {
        step: 'cancel-set-start',
        answer: workouts.startedSet === null ? 'refused' : 'cancelled',
        workouts: { ...workouts, startedSet: null },
      }
    case 'change-wearer': {
      const wearer = press.lifterSeed % session.lifters.length
      return {
        step: `change-wearer ${wearer} ${now}`,
        answer: 'changed',
        workouts: { ...workouts, wearer },
      }
    }
    case 'choose':
      break
  }
  const exercise = press.exerciseSeed % session.exercises.length
  const isChosen = turnAtFirstOf([exercise], session, entries) !== null
  return {
    step: `choose ${exercise} ${now}`,
    answer: isChosen ? 'chosen' : 'refused',
    workouts: isChosen ? { ...workouts, chosenExercise: exercise } : workouts,
  }
}

/** Each of `presses` as a driver step with the answer and workouts the model gives it, after a start at `STARTED_AT`. */
const play = (session: Session.Type, presses: ReadonlyArray<Press>): ReadonlyArray<PlayedPress> => {
  const played: Array<PlayedPress> = []
  let workouts = NOTHING_ENTERED
  let now = STARTED_AT
  for (const press of presses) {
    if (press.kind === 'enter' || press.kind === 'sit-out' || press.kind === 'start-set') {
      // A clock set back may land a little before the start.
      now = Math.max(STARTED_AT - 10, now + press.secondsLater)
    }
    const playedPress = playPress(session, workouts, press, now)
    played.push(playedPress)
    workouts = playedPress.workouts
  }
  return played
}

/** The workouts standing after every press. */
const lastWorkoutsOf = (played: ReadonlyArray<PlayedPress>): ModelWorkouts =>
  played.at(-1)?.workouts ?? NOTHING_ENTERED

export {
  exerciseUnderWay,
  entryPressesArbitrary,
  hasSetsLeft,
  lastWorkoutsOf,
  type ModelEntry,
  type ModelTurn,
  modelTurn,
  type ModelWorkouts,
  NOTHING_ENTERED,
  plannedAt,
  play,
  pressesArbitrary,
  pressesWithNoChoiceArbitrary,
  pressesWithSetsStartedArbitrary,
  setNumberOf,
  STARTED_AT,
  takeBackStep,
  turnInSessionOrder,
}
