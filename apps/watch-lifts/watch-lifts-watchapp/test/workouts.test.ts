import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildHostCDriver,
  type HostCDriver,
  numRunsFor,
} from '@wildflowerhealthio/kitchen-sink/test'
import type { Session } from '@wildflowerhealthio/watch-lifts-core-js/pkjs'
import * as fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'

import { sessionArbitrary, wireText } from './session-arbitrary.ts'

// workouts.c keeps the sets entered on the wrist and reads the turn from
// them, and workouts-persisted.c lays them out for persist storage. Neither
// needs the SDK: buildHostCDriver compiles them with the host C compiler
// under the sanitizers, driven through workouts-driver.c, one scenario (a
// session, then steps) per command line.
const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')

let driver: HostCDriver

beforeAll(() => {
  driver = buildHostCDriver({
    name: 'watch-lifts-workouts',
    sources: [
      join(packageDir, 'test/workouts-driver.c'),
      join(packageDir, 'src/c/bar-loading.c'),
      join(packageDir, 'src/c/workouts.c'),
      join(packageDir, 'src/c/workouts-persisted.c'),
      join(packageDir, 'src/c/workouts-text.c'),
      join(packageDir, 'src/c/finished-workout-wire.c'),
      join(packageDir, 'src/c/rest.c'),
      join(packageDir, 'src/c/session-text.c'),
      join(packageDir, 'src/c/session-wire.c'),
      join(packageDir, 'src/c/session.c'),
    ],
  })
})

afterAll(() => {
  driver.dispose()
})

/** Runs `steps` on workouts of `session` that begin reset, and returns each step's output. */
const runScenario = (session: Session.Type, steps: ReadonlyArray<string>): ReadonlyArray<string> =>
  driver.run(`${wireText(session)} | ${steps.join('; ')}`).split('; ')

/** pebble.h's PERSIST_DATA_MAX_LENGTH: the most one persist value holds. */
const PERSIST_VALUE_MAX_BYTES = 256

/** When the scenarios press start, in seconds since the epoch. */
const STARTED_AT = 1_800_000_000
const TWELVE_HOURS_IN_SECONDS = 12 * 60 * 60

const fiveByFive = (load: number): Session.PlannedExercise => ({ load, sets: 5, reps: 5 })

const sessionOf = (
  lifterNames: ReadonlyArray<string>,
  exercises: ReadonlyArray<Session.Exercise>
): Session.Type => ({
  id: '0123456789abcdef',
  unit: '[lb_av]',
  barWeight: 45,
  lifters: lifterNames.map((name) => ({ name })),
  exercises,
})

const SQUAT: Session.Exercise = {
  exerciseId: 'squat',
  name: 'Squat',
  planned: [fiveByFive(60), fiveByFive(65)],
}

const BENCH_PRESS: Session.Exercise = {
  exerciseId: 'bench-press',
  name: 'Bench Press',
  planned: [fiveByFive(50), fiveByFive(55)],
}

/** One set for the first lifter, three for the second. */
const DEADLIFT: Session.Exercise = {
  exerciseId: 'deadlift',
  name: 'Deadlift',
  planned: [
    { load: 85, sets: 1, reps: 5 },
    { load: 85, sets: 3, reps: 5 },
  ],
}

const PAIR_AT_SQUAT = sessionOf(['Ruth', 'Chloe'], [SQUAT])
const PAIR_AT_SQUAT_THEN_BENCH = sessionOf(['Ruth', 'Chloe'], [SQUAT, BENCH_PRESS])

/** Start, then `count` sets each entered at 5 reps a minute apart, printing the turn before each. */
const turnsWhileEntering = (count: number): ReadonlyArray<string> => [
  `start ${STARTED_AT}`,
  ...Array.from({ length: count }, (_, index) => [
    'turn',
    `enter 5 ${STARTED_AT + 60 * (index + 1)}`,
  ]).flat(),
  'turn',
]

/** The turns among `results`, which `turnsWhileEntering` asked for. */
const turnsOf = (results: ReadonlyArray<string>): ReadonlyArray<string> =>
  results.filter((_, index) => index % 2 === 1)

// The model the properties hold workouts.c to: the entries in the order made,
// and the turn rule over them, written from the document's wording.
type ModelEntry =
  | {
      readonly kind: 'set'
      readonly exercise: number
      readonly lifter: number
      readonly reps: number
    }
  | { readonly kind: 'sit-out'; readonly exercise: number; readonly lifter: number }

interface ModelTurn {
  readonly exercise: number
  readonly lifter: number
  readonly set: number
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

/** The first exercise at which some lifter has sets left, and there the lifter with the fewest entered, the first on a tie. */
const modelTurn = (session: Session.Type, entries: ReadonlyArray<ModelEntry>): ModelTurn | null => {
  for (const exercise of session.exercises.keys()) {
    const turns = [...session.lifters.keys()]
      .filter((lifter) => hasSetsLeft(session, entries, exercise, lifter))
      .map((lifter) => ({ exercise, lifter, set: enteredSetCount(entries, exercise, lifter) }))
      .toSorted((one, other) => one.set - other.set)
    if (turns[0] !== undefined) {
      return turns[0]
    }
  }
  return null
}

const turnText = (turn: ModelTurn | null): string =>
  turn === null ? 'none' : `${turn.exercise} ${turn.lifter} ${turn.set}`

const lastEntryText = (entries: ReadonlyArray<ModelEntry>): string => {
  const last = entries.at(-1)
  if (last === undefined) {
    return 'none'
  }
  return last.kind === 'sit-out'
    ? `sit-out ${last.exercise} ${last.lifter}`
    : `set ${last.exercise} ${last.lifter} ${enteredSetCount(entries, last.exercise, last.lifter) - 1} ${last.reps}`
}

/** Something a lifter does at the watch, whatever the turn is when they do it. */
type Press =
  | { readonly kind: 'enter'; readonly repsShort: number; readonly secondsLater: number }
  | { readonly kind: 'sit-out'; readonly lifterSeed: number; readonly secondsLater: number }
  | { readonly kind: 'take-back' }

/** The same second as the press before, a clock set back, or up to a long rest later. */
const secondsLaterArbitrary = fc.oneof(
  { weight: 1, arbitrary: fc.constant(0) },
  { weight: 1, arbitrary: fc.integer({ min: -30, max: -1 }) },
  { weight: 6, arbitrary: fc.integer({ min: 1, max: 400 }) }
)

const enterArbitrary: fc.Arbitrary<Press> = fc.record({
  kind: fc.constant('enter' as const),
  // Most sets reach their reps.
  repsShort: fc.oneof(
    { weight: 3, arbitrary: fc.constant(0) },
    { weight: 1, arbitrary: fc.nat({ max: 99 }) }
  ),
  secondsLater: secondsLaterArbitrary,
})

const sitOutArbitrary: fc.Arbitrary<Press> = fc.record({
  kind: fc.constant('sit-out' as const),
  lifterSeed: fc.nat(),
  secondsLater: secondsLaterArbitrary,
})

const entryPressesArbitrary = fc.array(
  fc.oneof({ weight: 8, arbitrary: enterArbitrary }, { weight: 1, arbitrary: sitOutArbitrary }),
  { maxLength: 60 }
)

const pressesArbitrary = fc.array(
  fc.oneof(
    { weight: 8, arbitrary: enterArbitrary },
    { weight: 1, arbitrary: sitOutArbitrary },
    { weight: 2, arbitrary: fc.constant<Press>({ kind: 'take-back' }) }
  ),
  { maxLength: 60 }
)

interface PlayedPress {
  /** The driver step that makes the press. */
  readonly step: string
  /** What workouts.c should answer it with. */
  readonly answer: string
  /** The model's entries once it is made. */
  readonly entries: ReadonlyArray<ModelEntry>
}

/** Each of `presses` as a driver step with the answer and entries the model gives it, after a start at `STARTED_AT`. */
const play = (session: Session.Type, presses: ReadonlyArray<Press>): ReadonlyArray<PlayedPress> => {
  const played: Array<PlayedPress> = []
  let entries: ReadonlyArray<ModelEntry> = []
  let now = STARTED_AT
  for (const press of presses) {
    const turn = modelTurn(session, entries)
    if (press.kind === 'take-back') {
      const answer = entries.length > 0 ? 'taken-back' : 'refused'
      entries = entries.slice(0, -1)
      played.push({ step: 'take-back', answer, entries })
      continue
    }
    // A clock set back may land a little before the start.
    now = Math.max(STARTED_AT - 10, now + press.secondsLater)
    if (press.kind === 'enter') {
      const repsAskedFor =
        turn === null ? 0 : (plannedAt(session, turn.exercise, turn.lifter)?.reps ?? 0)
      const reps = Math.max(0, repsAskedFor - press.repsShort)
      if (turn !== null) {
        entries = [...entries, { kind: 'set', exercise: turn.exercise, lifter: turn.lifter, reps }]
      }
      played.push({
        step: `enter ${reps} ${now}`,
        answer: turn === null ? 'refused' : 'entered',
        entries,
      })
      continue
    }
    const lifter = press.lifterSeed % session.lifters.length
    const sitsOut = turn !== null && hasSetsLeft(session, entries, turn.exercise, lifter)
    if (turn !== null && sitsOut) {
      entries = [...entries, { kind: 'sit-out', exercise: turn.exercise, lifter }]
    }
    played.push({
      step: `sit-out ${lifter} ${now}`,
      answer: sitsOut ? 'sat-out' : 'refused',
      entries,
    })
  }
  return played
}

/** The persisted bytes of each lifter's workout, from what the driver's `workouts` step prints. */
const workoutBytesOf = (workoutsText: string): ReadonlyArray<string> =>
  workoutsText.split(' | ').slice(1)

describe('workouts_turn', () => {
  it('should have no turn before start is pressed', () => {
    expect(runScenario(PAIR_AT_SQUAT, ['phase', 'turn', 'turn-after'])).toEqual([
      'not-started',
      'none',
      'none',
    ])
  })

  it('should alternate two lifters from set 1, the first lifter first', () => {
    const results = runScenario(PAIR_AT_SQUAT, turnsWhileEntering(10))

    expect(turnsOf(results)).toEqual([
      '0 0 0',
      '0 1 0',
      '0 0 1',
      '0 1 1',
      '0 0 2',
      '0 1 2',
      '0 0 3',
      '0 1 3',
      '0 0 4',
      '0 1 4',
      'none',
    ])
  })

  it('should give a lifter alone every turn', () => {
    const alone = sessionOf(['Ruth'], [{ ...SQUAT, planned: [{ load: 60, sets: 3, reps: 5 }] }])

    const results = runScenario(alone, turnsWhileEntering(3))

    expect(turnsOf(results)).toEqual(['0 0 0', '0 0 1', '0 0 2', 'none'])
  })

  it('should let the lifter with more sets finish them alone: first, second, second, second', () => {
    const results = runScenario(sessionOf(['Ruth', 'Chloe'], [DEADLIFT]), turnsWhileEntering(4))

    expect(turnsOf(results)).toEqual(['0 0 0', '0 1 0', '0 1 1', '0 1 2', 'none'])
  })

  it("should give every turn to the other lifter at an exercise one's planned workout lacks", () => {
    const session = sessionOf(
      ['Ruth', 'Chloe'],
      [
        {
          exerciseId: 'row',
          name: 'Bent Over Row',
          planned: [null, { load: 55, sets: 2, reps: 5 }],
        },
      ]
    )

    const results = runScenario(session, [...turnsWhileEntering(2), 'standing 0 0', 'standing 0 1'])

    expect(results.slice(1)).toEqual([
      '0 1 0',
      'entered',
      '0 1 1',
      'entered',
      'none',
      'not-asked',
      'entered-every-set',
    ])
  })

  it('should move to the next exercise when nobody has a set left', () => {
    const session = sessionOf(['Ruth', 'Chloe'], [DEADLIFT, SQUAT])

    const results = runScenario(session, turnsWhileEntering(5))

    expect(turnsOf(results)).toEqual(['0 0 0', '0 1 0', '0 1 1', '0 1 2', '1 0 0', '1 1 0'])
  })

  it('should follow the turn rule through any presses, and never give a turn to a lifter with no set left', () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesArbitrary, (session, presses) => {
        // Arrange
        const played = play(session, presses)

        // Act
        const results = runScenario(session, [
          `start ${STARTED_AT}`,
          ...played.flatMap(({ step }) => [step, 'turn', 'last-entry']),
        ])

        // Assert
        expect(results).toEqual([
          'started',
          ...played.flatMap(({ answer, entries }) => [
            answer,
            turnText(modelTurn(session, entries)),
            lastEntryText(entries),
          ]),
        ])
        for (const { entries } of played) {
          const turn = modelTurn(session, entries)
          expect(turn === null || hasSetsLeft(session, entries, turn.exercise, turn.lifter)).toBe(
            true
          )
        }
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should give every set asked for one turn, then none', () => {
    fc.assert(
      fc.property(sessionArbitrary, (session) => {
        // Arrange
        const setsAskedFor = session.lifters.map((_, lifter) =>
          session.exercises.reduce(
            (sets, _exercise, exercise) => sets + (plannedAt(session, exercise, lifter)?.sets ?? 0),
            0
          )
        )
        const everySet = setsAskedFor.reduce((sets, ofLifter) => sets + ofLifter, 0)

        // Act
        const results = runScenario(session, [
          `start ${STARTED_AT}`,
          ...Array.from({ length: everySet }, (_, index) => `enter 0 ${STARTED_AT + index}`),
          'turn',
          `enter 0 ${STARTED_AT + everySet}`,
          ...session.lifters.map((_, lifter) => `entered-set-count ${lifter}`),
        ])

        // Assert
        expect(results).toEqual([
          'started',
          ...Array.from({ length: everySet }, () => 'entered'),
          'none',
          'refused',
          ...setsAskedFor.map(String),
        ])
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })
})

describe('workouts_turn_after', () => {
  it("should be the other lifter's set while both have sets left", () => {
    expect(runScenario(PAIR_AT_SQUAT, [`start ${STARTED_AT}`, 'turn', 'turn-after'])).toEqual([
      'started',
      '0 0 0',
      '0 1 0',
    ])
  })

  it("should be the same lifter's next set when the other has none left", () => {
    const results = runScenario(sessionOf(['Ruth', 'Chloe'], [DEADLIFT]), [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      'turn',
      'turn-after',
    ])

    expect(results.slice(2)).toEqual(['0 1 0', '0 1 1'])
  })

  it('should reach into the next exercise, and be none after the last turn', () => {
    const oneSet: Session.PlannedExercise = { load: 60, sets: 1, reps: 5 }
    const session = sessionOf(
      ['Ruth'],
      [
        { ...DEADLIFT, planned: [oneSet] },
        { ...SQUAT, planned: [oneSet] },
      ]
    )

    const results = runScenario(session, [
      `start ${STARTED_AT}`,
      'turn-after',
      `enter 5 ${STARTED_AT + 60}`,
      'turn',
      'turn-after',
    ])

    expect(results).toEqual(['started', '1 0 0', 'entered', '1 0 0', 'none'])
  })

  it('should be the turn that entering the current one gives', () => {
    fc.assert(
      fc.property(sessionArbitrary, entryPressesArbitrary, (session, presses) => {
        const played = play(session, presses)

        const results = runScenario(session, [
          `start ${STARTED_AT}`,
          ...played.map(({ step }) => step),
          'turn-after',
          `enter 0 ${STARTED_AT + TWELVE_HOURS_IN_SECONDS}`,
          'turn',
        ])

        expect(results.at(-3)).toBe(results.at(-1))
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })
})

describe('workouts_enter_set', () => {
  it('should enter a short set, down to no rep made, and refuse more reps than asked for', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 6 ${STARTED_AT + 60}`,
      `enter 4 ${STARTED_AT + 60}`,
      `enter 0 ${STARTED_AT + 120}`,
      'last-entry',
      'turn',
    ])

    expect(results).toEqual(['started', 'refused', 'entered', 'entered', 'set 0 1 0 0', '0 0 1'])
  })

  it('should enter nothing before start or after finish', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `enter 5 ${STARTED_AT}`,
      `sit-out 0 ${STARTED_AT}`,
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      'finish',
      `enter 5 ${STARTED_AT + 120}`,
      `sit-out 1 ${STARTED_AT + 120}`,
      'take-back',
      'last-entry',
    ])

    expect(results).toEqual([
      'refused',
      'refused',
      'started',
      'entered',
      'finished',
      'refused',
      'refused',
      'refused',
      'set 0 0 0 5',
    ])
  })
})

describe('workouts_sit_out', () => {
  it('should give the other lifter every turn left at the exercise, and keep the sets entered', () => {
    const results = runScenario(PAIR_AT_SQUAT_THEN_BENCH, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `enter 5 ${STARTED_AT + 120}`,
      `sit-out 1 ${STARTED_AT + 180}`,
      'standing 0 1',
      'entered-set-count 1',
      ...turnsWhileEntering(4).slice(1),
    ])

    expect(results.slice(3)).toEqual([
      'sat-out',
      'sat-out',
      '1',
      '0 0 1',
      'entered',
      '0 0 2',
      'entered',
      '0 0 3',
      'entered',
      '0 0 4',
      'entered',
      '1 0 0',
    ])
  })

  it('should move to the next exercise when every lifter with sets left sits out', () => {
    const results = runScenario(PAIR_AT_SQUAT_THEN_BENCH, [
      `start ${STARTED_AT}`,
      `sit-out 0 ${STARTED_AT + 60}`,
      'turn',
      `sit-out 1 ${STARTED_AT + 120}`,
      'turn',
    ])

    expect(results).toEqual(['started', 'sat-out', '0 1 0', 'sat-out', '1 0 0'])
  })

  it('should refuse a lifter with no set left at the exercise, and one the session lacks', () => {
    const results = runScenario(sessionOf(['Ruth', 'Chloe'], [DEADLIFT]), [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `sit-out 0 ${STARTED_AT + 120}`,
      `sit-out 2 ${STARTED_AT + 120}`,
      `sit-out 1 ${STARTED_AT + 120}`,
      `sit-out 1 ${STARTED_AT + 180}`,
      'turn',
    ])

    expect(results.slice(2)).toEqual(['refused', 'refused', 'sat-out', 'refused', 'none'])
  })
})

describe('workouts_take_back_last_entry', () => {
  it('should take back a set, then the one before, into the exercise before', () => {
    const session = sessionOf(['Ruth', 'Chloe'], [DEADLIFT, SQUAT])

    const results = runScenario(session, [
      `start ${STARTED_AT}`,
      ...[1, 2, 3, 4].map((minute) => `enter 5 ${STARTED_AT + 60 * minute}`),
      `enter 4 ${STARTED_AT + 300}`,
      'turn',
      'last-entry',
      'take-back',
      'turn',
      'last-entry',
      'take-back',
      'turn',
      'last-entry',
    ])

    expect(results.slice(6)).toEqual([
      '1 1 0',
      'set 1 0 0 4',
      'taken-back',
      '1 0 0',
      'set 0 1 2 5',
      'taken-back',
      '0 1 2',
      'set 0 1 1 5',
    ])
  })

  it('should bring a lifter who sat out back while the sit-out is the latest entry', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `sit-out 1 ${STARTED_AT + 120}`,
      'last-entry',
      'turn',
      'take-back',
      'standing 0 1',
      'turn',
      'last-entry',
    ])

    expect(results.slice(3)).toEqual([
      'sit-out 0 1',
      '0 0 1',
      'taken-back',
      'has-sets-left',
      '0 1 0',
      'set 0 0 0 5',
    ])
  })

  // A double press, and a clock the phone has just set back.
  it('should take back the entry made last, whatever the clock said when it was made', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 600}`,
      `enter 4 ${STARTED_AT + 600}`,
      `sit-out 0 ${STARTED_AT + 600}`,
      `enter 3 ${STARTED_AT + 30}`,
      'last-entry',
      'take-back',
      'last-entry',
      'take-back',
      'last-entry',
      'take-back',
      'last-entry',
    ])

    expect(results.slice(5)).toEqual([
      'set 0 1 1 3',
      'taken-back',
      'sit-out 0 0',
      'taken-back',
      'set 0 1 0 4',
      'taken-back',
      'set 0 0 0 5',
    ])
  })

  it('should refuse with nothing entered', () => {
    expect(runScenario(PAIR_AT_SQUAT, [`start ${STARTED_AT}`, 'take-back', 'workouts'])).toEqual([
      'started',
      'refused',
      runScenario(PAIR_AT_SQUAT, [`start ${STARTED_AT}`, 'workouts'])[1],
    ])
  })

  it('should restore exactly the workouts and the turn there were before each entry', () => {
    fc.assert(
      fc.property(sessionArbitrary, entryPressesArbitrary, (session, presses) => {
        // Arrange: the presses that enter something.
        const entered = play(session, presses).filter(({ answer }) => answer !== 'refused')

        // Act: what the workouts hold and the turn, before any entry and after each, then again after each is taken back.
        const results = runScenario(session, [
          `start ${STARTED_AT}`,
          'workouts',
          'turn',
          ...entered.flatMap(({ step }) => [step, 'workouts', 'turn']),
          ...entered.flatMap(() => ['take-back', 'workouts', 'turn']),
        ])

        // Assert: taking back walks the same states, backwards.
        const workoutsAndTurnAt = (index: number): ReadonlyArray<string | undefined> =>
          results.slice(index, index + 2)
        const firstTakeBack = 3 + 3 * entered.length
        const beforeEachEntry = entered.map((_, entry) => workoutsAndTurnAt(1 + 3 * entry))
        const afterEachTakeBack = entered.map((_, takeBack) =>
          workoutsAndTurnAt(firstTakeBack + 3 * takeBack + 1)
        )
        expect(entered.map((_, takeBack) => results[firstTakeBack + 3 * takeBack])).toEqual(
          entered.map(() => 'taken-back')
        )
        expect(afterEachTakeBack).toEqual(beforeEachEntry.toReversed())
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })
})

describe('workouts_timed_out', () => {
  it('should time out more than 12 hours after start, and then enter nothing', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      'sizes',
      `timed-out ${STARTED_AT + TWELVE_HOURS_IN_SECONDS + 1}`,
      `start ${STARTED_AT}`,
      `timed-out ${STARTED_AT - 1}`,
      `timed-out ${STARTED_AT + TWELVE_HOURS_IN_SECONDS}`,
      `enter 5 ${STARTED_AT + TWELVE_HOURS_IN_SECONDS}`,
      `timed-out ${STARTED_AT + TWELVE_HOURS_IN_SECONDS + 1}`,
      `enter 5 ${STARTED_AT + TWELVE_HOURS_IN_SECONDS + 1}`,
      `sit-out 1 ${STARTED_AT + TWELVE_HOURS_IN_SECONDS + 1}`,
      'finish',
      `timed-out ${STARTED_AT + TWELVE_HOURS_IN_SECONDS + 1}`,
      'ended-at',
    ])

    expect(results).toEqual([
      expect.stringMatching(new RegExp(` ${TWELVE_HOURS_IN_SECONDS}$`)),
      'no',
      'started',
      'no',
      'no',
      'entered',
      'yes',
      'refused',
      'refused',
      'finished',
      'no',
      String(STARTED_AT + TWELVE_HOURS_IN_SECONDS),
    ])
  })
})

describe('workouts_finish', () => {
  it('should finish with sets left, ending at the last set entered and not at a sit-out', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `enter 5 ${STARTED_AT + 150}`,
      `sit-out 0 ${STARTED_AT + 400}`,
      'finish',
      'ended-at',
      'turn',
      'entered-set-count 0',
      'entered-set-count 1',
    ])

    expect(results.slice(4)).toEqual(['finished', String(STARTED_AT + 150), 'none', '1', '1'])
  })

  it('should go back to not started, keeping nothing, when nobody entered a set', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      'workouts',
      `start ${STARTED_AT}`,
      `sit-out 1 ${STARTED_AT + 60}`,
      'finish',
      'workouts',
    ])

    expect(results).toEqual([results[0], 'started', 'sat-out', 'not-started', results[0]])
  })

  it("should count a lifter's sets over every exercise", () => {
    const results = runScenario(sessionOf(['Ruth', 'Chloe'], [DEADLIFT, SQUAT]), [
      ...turnsWhileEntering(7),
      'entered-set-count 0',
      'entered-set-count 1',
    ])

    expect(results.slice(-2)).toEqual(['3', '4'])
  })
})

describe('the persisted workouts', () => {
  it('should fit each in one persist value', () => {
    const [workoutSize = 0, progressSize = 0] =
      runScenario(PAIR_AT_SQUAT, ['sizes'])[0]?.split(' ').map(Number) ?? []

    expect(workoutSize).toBeGreaterThan(0)
    expect(workoutSize).toBeLessThanOrEqual(PERSIST_VALUE_MAX_BYTES)
    expect(progressSize).toBeGreaterThan(0)
    expect(progressSize).toBeLessThanOrEqual(PERSIST_VALUE_MAX_BYTES)
  })

  it('should lay a workout out by exercise: the count, the sit-out, then each set', () => {
    const [, , , , workouts = ''] = runScenario(PAIR_AT_SQUAT_THEN_BENCH, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `enter 4 ${STARTED_AT + 300}`,
      `sit-out 1 ${STARTED_AT + 301}`,
      'workouts',
    ])
    const exerciseBytes = 4 + 3 * 8
    const zeros = (count: number): ReadonlyArray<number> => Array.from({ length: count }, () => 0)

    expect(workouts.split(' | ')).toEqual([
      `underway ${STARTED_AT}`,
      // One set at 60 seconds: 5 reps.
      [1, 0, 0, 0, 60, 0, 5, ...zeros(exerciseBytes - 7), ...zeros(5 * exerciseBytes)].join(' '),
      // One set at 300 seconds, 44 + 256: 4 reps. Sat out at 301.
      [1, 1, 45, 1, 44, 1, 4, ...zeros(exerciseBytes - 7), ...zeros(5 * exerciseBytes)].join(' '),
    ])
  })

  it('should come back from their bytes as they were, each within one persist value', () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesArbitrary, (session, presses) => {
        // Arrange: workouts under way after some presses, as their persisted bytes.
        const played = play(session, presses)
        const [workouts = '', progress = ''] = runScenario(session, [
          `start ${STARTED_AT}`,
          ...played.map(({ step }) => step),
          'workouts',
          'progress',
        ]).slice(-2)
        const workoutBytes = workoutBytesOf(workouts)

        // Act: decoded into workouts that begin reset.
        const results = runScenario(session, [
          `decode-progress ${progress}`,
          ...workoutBytes.map((bytes, lifter) => `decode-workout ${lifter} ${bytes}`),
          'workouts',
          'progress',
        ])

        // Assert
        expect(results).toEqual([
          'decoded',
          ...session.lifters.map(() => 'decoded'),
          workouts,
          progress,
        ])
        for (const bytes of [...workoutBytes, progress]) {
          expect(bytes.split(' ').length).toBeLessThanOrEqual(PERSIST_VALUE_MAX_BYTES)
        }
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should refuse a workout the session does not ask the lifter for, leaving the workout as it was', () => {
    // Arrange: one set of 5 reps entered at the first exercise.
    const [, , workouts = ''] = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      'workouts',
    ])
    const bytes = (workoutBytesOf(workouts)[0] ?? '').split(' ').map(Number)
    const withByte = (offset: number, value: number): string =>
      bytes.map((byte, index) => (index === offset ? value : byte)).join(' ')
    const exerciseBytes = 4 + 3 * 8

    // Act
    const results = runScenario(PAIR_AT_SQUAT, [
      `decode-workout 0 ${bytes.join(' ')}`,
      `decode-workout 0 ${bytes.slice(1).join(' ')}`,
      `decode-workout 0 ${[...bytes, 0].join(' ')}`,
      // More sets than asked for.
      `decode-workout 0 ${withByte(0, 6)}`,
      // More reps than asked for.
      `decode-workout 0 ${withByte(6, 6)}`,
      // A sat-out byte that is neither, and a time with no sit-out.
      `decode-workout 0 ${withByte(1, 2)}`,
      `decode-workout 0 ${withByte(2, 1)}`,
      // A set past the count, and a set at an exercise the session lacks.
      `decode-workout 0 ${withByte(9, 5)}`,
      `decode-workout 0 ${withByte(exerciseBytes, 1)}`,
      'workouts',
    ])

    // Assert
    expect(results).toEqual([
      'decoded',
      ...Array.from({ length: 8 }, () => 'rejected untouched'),
      `not-started 0 | ${bytes.join(' ')} | ${bytes.map(() => 0).join(' ')}`,
    ])
  })

  it('should refuse a workout for a lifter the session lacks', () => {
    const alone = sessionOf(['Ruth'], [{ ...SQUAT, planned: [fiveByFive(60)] }])
    const [workouts = ''] = runScenario(alone, ['workouts'])

    const results = runScenario(alone, [`decode-workout 1 ${workoutBytesOf(workouts)[0] ?? ''}`])

    expect(results).toEqual(['rejected untouched'])
  })

  it("should refuse the progress of another session's workouts, and anything that is no progress", () => {
    // Arrange
    const [, progress = ''] = runScenario(PAIR_AT_SQUAT, [`start ${STARTED_AT}`, 'progress'])
    const bytes = progress.split(' ').map(Number)
    const withByte = (offset: number, value: number): string =>
      bytes.map((byte, index) => (index === offset ? value : byte)).join(' ')
    const otherSession: Session.Type = { ...PAIR_AT_SQUAT, id: 'fedcba9876543210' }

    // Act
    const inOtherSession = runScenario(otherSession, [`decode-progress ${progress}`, 'workouts'])
    const results = runScenario(PAIR_AT_SQUAT, [
      // Another version, a phase that is not persisted, another length, a
      // confirmation that is neither yes nor no, and one for workouts under
      // way.
      `decode-progress ${withByte(0, (bytes[0] ?? 0) + 1)}`,
      `decode-progress ${withByte(9, 0)}`,
      `decode-progress ${withByte(9, 3)}`,
      `decode-progress ${bytes.slice(1).join(' ')}`,
      `decode-progress ${withByte(14, 2)}`,
      `decode-progress ${withByte(15, 1)}`,
      'phase',
      `decode-progress ${progress}`,
      'workouts',
    ])

    // Assert
    expect(inOtherSession[0]).toBe('rejected')
    expect(inOtherSession[1]).toMatch(/^not-started 0 /)
    expect(results.slice(0, 8)).toEqual([
      'rejected',
      'rejected',
      'rejected',
      'rejected',
      'rejected',
      'rejected',
      'not-started',
      'decoded',
    ])
    expect(results[8]).toMatch(new RegExp(`^underway ${STARTED_AT} `))
  })
})

describe('workouts_all_received_by_phone', () => {
  it("should be every lifter's with a set entered, and only once workouts are finished", () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      'all-received',
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `enter 5 ${STARTED_AT + 120}`,
      'mark-received 0',
      'all-received',
      'finish',
      'all-received',
      'mark-received 0',
      'all-received',
      'mark-received 1',
      'all-received',
    ])

    expect(results).toEqual([
      'no',
      'started',
      'entered',
      'entered',
      'refused',
      'no',
      'finished',
      'no',
      'marked',
      'no',
      'marked',
      'yes',
    ])
  })

  it('should not wait on a lifter who entered no set, and refuse to mark one', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      'finish',
      'mark-received 1',
      'mark-received 0',
      'all-received',
    ])

    expect(results.slice(3)).toEqual(['refused', 'marked', 'yes'])
  })

  // What a build before finished workouts went to the phone persisted: the
  // progress without its last bytes, under version 1.
  it('should read version 1 of the progress, under way or finished, as no workout confirmed', () => {
    const steps = [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `enter 5 ${STARTED_AT + 120}`,
    ]
    const [, , , underway = ''] = runScenario(PAIR_AT_SQUAT, [...steps, 'progress'])
    const [, , , , , finished = ''] = runScenario(PAIR_AT_SQUAT, [
      ...steps,
      'finish',
      'mark-received 0',
      'progress',
    ])
    const [, versionOneSize = 0, , versionOne = 0] = runScenario(PAIR_AT_SQUAT, [
      'progress-sizes',
    ])[0]
      ?.split(' ')
      .map(Number) ?? [0, 0, 0, 0]
    const asVersionOne = (progress: string): string =>
      [versionOne, ...progress.split(' ').slice(1, versionOneSize)].join(' ')

    const results = runScenario(PAIR_AT_SQUAT, [
      `decode-progress ${asVersionOne(underway)}`,
      'progress',
      `decode-progress ${asVersionOne(finished)}`,
      'progress',
      `decode-progress ${asVersionOne(underway)} 0`,
      // Too long for version 1, and version 1's number on this version's length.
      `decode-progress ${[versionOne, ...underway.split(' ').slice(1)].join(' ')}`,
    ])

    const finishedWithNoneConfirmed = [...finished.split(' ').slice(0, versionOneSize), 0, 0].join(
      ' '
    )
    expect(finished).not.toBe(finishedWithNoneConfirmed)
    expect(results).toEqual([
      'decoded',
      underway,
      'decoded',
      finishedWithNoneConfirmed,
      'rejected',
      'rejected',
    ])
  })

  it('should come back from the persisted progress', () => {
    const [, , , , , progress = ''] = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `enter 5 ${STARTED_AT + 120}`,
      'finish',
      'mark-received 1',
      'progress',
    ])

    const results = runScenario(PAIR_AT_SQUAT, [`decode-progress ${progress}`, 'progress', 'phase'])

    expect(results).toEqual(['decoded', progress, 'finished'])
  })
})
