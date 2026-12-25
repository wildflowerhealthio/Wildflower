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
import {
  entryPressesArbitrary,
  hasSetsLeft,
  lastWorkoutsOf,
  type ModelEntry,
  type ModelTurn,
  modelTurn,
  plannedAt,
  play,
  pressesArbitrary,
  pressesWithNoChoiceArbitrary,
  setNumberOf,
  STARTED_AT,
  takeBackStep,
  turnInSessionOrder,
} from './workouts-model.ts'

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
      join(packageDir, 'src/c/timeline.c'),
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

const RUTH_ALONE_AT_SQUAT = sessionOf(['Ruth'], [{ ...SQUAT, planned: [fiveByFive(60)] }])

/** Start, then a lifter alone enters sets of 5, 4 and 3 reps, 60, 120 and 180 seconds in. */
const FIVE_FOUR_AND_THREE_REPS: ReadonlyArray<string> = [
  `start ${STARTED_AT}`,
  `enter 5 ${STARTED_AT + 60}`,
  `enter 4 ${STARTED_AT + 120}`,
  `enter 3 ${STARTED_AT + 180}`,
]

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

const turnText = (turn: ModelTurn | null): string =>
  turn === null ? 'none' : `${turn.exercise} ${turn.lifter} ${turn.set}`

const lastEntryText = (entries: ReadonlyArray<ModelEntry>): string => {
  const last = entries.at(-1)
  if (last === undefined) {
    return 'none'
  }
  return last.kind === 'sit-out'
    ? `sit-out ${last.exercise} ${last.lifter}`
    : `set ${last.exercise} ${last.lifter} ${setNumberOf(entries, entries.length - 1)} ${last.reps}`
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

  it('should give the turn in the session order while no exercise is chosen', () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesWithNoChoiceArbitrary, (session, presses) => {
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
          ...played.flatMap(({ answer, workouts: { entries } }) => [
            answer,
            turnText(turnInSessionOrder(session, entries)),
            lastEntryText(entries),
          ]),
        ])
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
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
          ...played.flatMap(({ answer, workouts }) => [
            answer,
            turnText(modelTurn(session, workouts)),
            lastEntryText(workouts.entries),
          ]),
        ])
        for (const { workouts } of played) {
          const turn = modelTurn(session, workouts)
          expect(
            turn === null || hasSetsLeft(session, workouts.entries, turn.exercise, turn.lifter)
          ).toBe(true)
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
      fc.property(sessionArbitrary, pressesArbitrary, (session, presses) => {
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

describe('workouts_take_back_entry, of the latest entry', () => {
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

describe('workouts_choose_exercise', () => {
  it('should put the chosen exercise under way, and bring the one left part-done back with its sets once the chosen one is done', () => {
    const session = sessionOf(['Ruth', 'Chloe'], [SQUAT, DEADLIFT, BENCH_PRESS])

    const results = runScenario(session, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `choose 1 ${STARTED_AT + 90}`,
      ...turnsWhileEntering(4).slice(1),
      'last-entry',
    ])

    expect(results.slice(2)).toEqual([
      'chosen',
      '1 0 0',
      'entered',
      '1 1 0',
      'entered',
      '1 1 1',
      'entered',
      '1 1 2',
      'entered',
      '0 1 0',
      'set 1 1 2 5',
    ])
  })

  it('should refuse an exercise nobody has sets left at, and one the session lacks, leaving the turn', () => {
    const session = sessionOf(['Ruth', 'Chloe'], [DEADLIFT, SQUAT])

    const results = runScenario(session, [
      `start ${STARTED_AT}`,
      `sit-out 0 ${STARTED_AT + 60}`,
      `sit-out 1 ${STARTED_AT + 120}`,
      `choose 0 ${STARTED_AT + 180}`,
      `choose 2 ${STARTED_AT + 180}`,
      'turn',
    ])

    expect(results.slice(3)).toEqual(['refused', 'refused', '1 0 0'])
  })

  it('should choose nothing before start, once timed out or after finish', () => {
    const results = runScenario(PAIR_AT_SQUAT_THEN_BENCH, [
      `choose 1 ${STARTED_AT}`,
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `choose 1 ${STARTED_AT + TWELVE_HOURS_IN_SECONDS + 1}`,
      'turn',
      'finish',
      `choose 1 ${STARTED_AT + 120}`,
    ])

    expect(results).toEqual([
      'refused',
      'started',
      'entered',
      'refused',
      '0 1 0',
      'finished',
      'refused',
    ])
  })
})

/** The scenario's workouts under way after `played`, then `steps`. */
const runAfter = (
  session: Session.Type,
  played: ReturnType<typeof play>,
  steps: ReadonlyArray<string>
): ReadonlyArray<string> =>
  runScenario(session, [`start ${STARTED_AT}`, ...played.map(({ step }) => step), ...steps]).slice(
    1 + played.length
  )

/** Any session, any presses in it, and an entry standing after them by its index. */
const enteredArbitrary = fc
  .tuple(sessionArbitrary, pressesArbitrary, fc.nat())
  .map(([session, presses, entrySeed]) => {
    const played = play(session, presses)
    const workouts = lastWorkoutsOf(played)
    return { session, played, workouts, index: entrySeed % Math.max(1, workouts.entries.length) }
  })
  .filter(({ workouts }) => workouts.entries.length > 0)

/** The workout bytes `entries` should be persisted as for `lifter`, written from workouts-persisted.h's layout. */
const expectedWorkoutBytes = (entries: ReadonlyArray<ModelEntry>, lifter: number): string => {
  const secondsBytes = (seconds: number): ReadonlyArray<number> => [seconds % 256, seconds >> 8]
  const exerciseBytes = Array.from({ length: 6 }, (_, exercise) => {
    const atExercise = entries.filter(
      (entry) => entry.exercise === exercise && entry.lifter === lifter
    )
    const sets = atExercise.flatMap((entry) =>
      entry.kind === 'set' ? [[...secondsBytes(entry.enteredAfterSeconds), entry.reps]] : []
    )
    const satOut = atExercise.find(({ kind }) => kind === 'sit-out')
    const bytes = [
      sets.length,
      satOut === undefined ? 0 : 1,
      ...secondsBytes(satOut?.enteredAfterSeconds ?? 0),
      ...sets.flat(),
    ]
    return [...bytes, ...Array.from({ length: 28 - bytes.length }, () => 0)]
  })
  return exerciseBytes.flat().join(' ')
}

describe('workouts_change_reps', () => {
  it('should change the reps of a set at any exercise, from 0 to the reps asked for, and refuse more', () => {
    const session = sessionOf(['Ruth', 'Chloe'], [DEADLIFT, SQUAT])

    const results = runScenario(session, [
      ...turnsWhileEntering(5),
      `change-reps 0 1 1 180 0 ${STARTED_AT + 400}`,
      `change-reps 1 0 0 300 4 ${STARTED_AT + 400}`,
      `change-reps 0 1 1 180 6 ${STARTED_AT + 400}`,
      'text entered-reps 0 1',
      'last-entry',
      'turn',
    ])

    expect(results.slice(-6)).toEqual([
      'changed',
      'changed',
      'refused',
      '5 0 5',
      'set 1 0 0 4',
      '1 1 0',
    ])
  })

  it('should refuse a set not entered, a sit-out, and an exercise or lifter the session lacks', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `sit-out 1 ${STARTED_AT + 120}`,
      `change-reps 0 0 1 60 4 ${STARTED_AT + 180}`,
      `change-reps 0 1 0 120 4 ${STARTED_AT + 180}`,
      `change-reps-of-sit-out 0 1 120 4 ${STARTED_AT + 180}`,
      `change-reps 1 0 0 60 4 ${STARTED_AT + 180}`,
      `change-reps 0 2 0 60 4 ${STARTED_AT + 180}`,
    ])

    expect(results.slice(3)).toEqual(['refused', 'refused', 'refused', 'refused', 'refused'])
  })

  it('should refuse a set read before another was taken back, leaving the one now in its place', () => {
    const results = runScenario(RUTH_ALONE_AT_SQUAT, [
      ...FIVE_FOUR_AND_THREE_REPS,
      `take-back-set 0 0 0 60 ${STARTED_AT + 240}`,
      `change-reps 0 0 0 60 1 ${STARTED_AT + 250}`,
      'text entered-reps 0 0',
      `change-reps 0 0 0 120 1 ${STARTED_AT + 260}`,
      'text entered-reps 0 0',
    ])

    expect(results.slice(4)).toEqual(['taken-back', 'refused', '4 3 - - -', 'changed', '1 3 - - -'])
  })

  it('should change nothing once timed out or after finish', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `change-reps 0 0 0 60 4 ${STARTED_AT + TWELVE_HOURS_IN_SECONDS + 1}`,
      'finish',
      `change-reps 0 0 0 60 4 ${STARTED_AT + 120}`,
      'last-entry',
    ])

    expect(results.slice(2)).toEqual(['refused', 'finished', 'refused', 'set 0 0 0 5'])
  })
})

describe('workouts_take_back_entry, of any entry', () => {
  it('should take back a middle set, move the ones after it up with their times, and leave the exercise under way', () => {
    const session = sessionOf(['Ruth', 'Chloe'], [DEADLIFT, SQUAT])

    const results = runScenario(session, [
      `start ${STARTED_AT}`,
      ...[5, 5, 3, 4, 5].map((reps, index) => `enter ${reps} ${STARTED_AT + 60 * (index + 1)}`),
      `take-back-set 0 1 1 180 ${STARTED_AT + 400}`,
      'turn',
      'last-entry',
      'timeline',
    ])

    // Chloe's third deadlift set, 4 reps at 240 seconds, is now her second,
    // and the set she has left comes back after the squats under way.
    expect(results.slice(6, 9)).toEqual(['taken-back', '1 1 0', 'set 1 0 0 5'])
    expect(results[9]).toMatch(
      /exercise 0, set 0 0 0 5 60, set 0 1 0 5 120, set 0 1 1 4 240, exercise 1, set 1 0 0 5 300, turn 1 1 0,.*, exercise 0, turn 0 1 2, finish$/
    )
  })

  it('should put the exercise of the latest entry under way, in place of the one chosen since', () => {
    const results = runScenario(PAIR_AT_SQUAT_THEN_BENCH, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `choose 1 ${STARTED_AT + 90}`,
      'turn',
      `take-back-set 0 0 0 60 ${STARTED_AT + 120}`,
      'turn',
    ])

    expect(results.slice(2)).toEqual(['chosen', '1 0 0', 'taken-back', '0 0 0'])
  })

  // The chosen exercise has sets left again once one is taken back there.
  it('should leave the exercise under way when a set is taken back at the one chosen before it', () => {
    const session = sessionOf(['Ruth', 'Chloe'], [SQUAT, DEADLIFT])

    const results = runScenario(session, [
      `start ${STARTED_AT}`,
      `choose 1 ${STARTED_AT}`,
      ...[1, 2, 3, 4, 5].map((minute) => `enter 5 ${STARTED_AT + 60 * minute}`),
      'turn',
      `take-back-set 1 1 0 120 ${STARTED_AT + 400}`,
      'turn',
    ])

    expect(results.slice(-3)).toEqual(['0 1 0', 'taken-back', '0 1 0'])
  })

  it('should bring a lifter who sat out back, though entries were made since', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `sit-out 0 ${STARTED_AT + 60}`,
      `enter 5 ${STARTED_AT + 120}`,
      `take-back-sit-out 0 0 60 ${STARTED_AT + 180}`,
      'turn',
      `take-back-sit-out 0 0 60 ${STARTED_AT + 180}`,
    ])

    expect(results.slice(2)).toEqual(['entered', 'taken-back', '0 0 0', 'refused'])
  })

  it('should refuse a set already taken back, leaving the one now in its place', () => {
    const results = runScenario(RUTH_ALONE_AT_SQUAT, [
      ...FIVE_FOUR_AND_THREE_REPS,
      `take-back-set 0 0 0 60 ${STARTED_AT + 240}`,
      `take-back-set 0 0 0 60 ${STARTED_AT + 250}`,
      'text entered-reps 0 0',
    ])

    expect(results.slice(4)).toEqual(['taken-back', 'refused', '4 3 - - -'])
  })

  it('should refuse a sit-out already taken back when the lifter has sat out again since', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `sit-out 0 ${STARTED_AT + 60}`,
      `take-back-sit-out 0 0 60 ${STARTED_AT + 70}`,
      `sit-out 0 ${STARTED_AT + 80}`,
      `take-back-sit-out 0 0 60 ${STARTED_AT + 90}`,
      'standing 0 0',
      `take-back-sit-out 0 0 80 ${STARTED_AT + 100}`,
    ])

    expect(results.slice(2)).toEqual(['taken-back', 'sat-out', 'refused', 'sat-out', 'taken-back'])
  })

  it('should refuse what is not entered, and anything once timed out or after finish', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `take-back-set 0 0 1 60 ${STARTED_AT + 120}`,
      `take-back-set 0 1 0 60 ${STARTED_AT + 120}`,
      `take-back-sit-out 0 0 60 ${STARTED_AT + 120}`,
      `take-back-set 1 0 0 60 ${STARTED_AT + 120}`,
      `take-back-set 0 2 0 60 ${STARTED_AT + 120}`,
      `take-back-set 0 0 0 60 ${STARTED_AT + TWELVE_HOURS_IN_SECONDS + 1}`,
      'finish',
      `take-back-set 0 0 0 60 ${STARTED_AT + 120}`,
      'last-entry',
    ])

    expect(results.slice(2)).toEqual([
      ...Array.from({ length: 6 }, () => 'refused'),
      'finished',
      'refused',
      'set 0 0 0 5',
    ])
  })

  it('should hold, after any presses, the entries standing and nothing else', () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesArbitrary, (session, presses) => {
        const played = play(session, presses)

        const [workouts = ''] = runAfter(session, played, ['workouts'])

        const { entries } = lastWorkoutsOf(played)
        expect(workoutBytesOf(workouts)).toEqual(
          session.lifters.map((_, lifter) => expectedWorkoutBytes(entries, lifter))
        )
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should leave the exercise under way for an earlier entry, and return to the exercise of the latest', () => {
    fc.assert(
      fc.property(enteredArbitrary, ({ session, played, workouts, index }) => {
        const { entries } = workouts
        const results = runAfter(session, played, [
          'turn',
          takeBackStep(entries, index, STARTED_AT),
          'turn',
        ])

        const [turnBefore = '', answer, turnAfter = ''] = results
        const isLatest = index === entries.length - 1
        const expectedExercise =
          isLatest || turnBefore === 'none'
            ? String(entries[index]?.exercise)
            : turnBefore.split(' ')[0]
        expect(answer).toBe('taken-back')
        // A set of a lifter who then sat out gives nobody a set back.
        fc.pre(turnAfter !== 'none')
        expect(turnAfter.split(' ')[0]).toBe(expectedExercise)
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  // Once an earlier entry is taken back the turn may be the other lifter's,
  // so the presses here take back none.
  it('should give the turn back to the latest entry, which entered again leaves the workouts just as they were', () => {
    const pressesTakingNothingBackArbitrary = pressesArbitrary.map((presses) =>
      presses.filter(({ kind }) => kind !== 'take-back' && kind !== 'take-back-entry')
    )
    fc.assert(
      fc.property(sessionArbitrary, pressesTakingNothingBackArbitrary, (session, presses) => {
        // Arrange
        const played = play(session, presses)
        const latest = lastWorkoutsOf(played).entries.at(-1)
        fc.pre(latest !== undefined)
        const enteredAt = STARTED_AT + latest.enteredAfterSeconds
        const again =
          latest.kind === 'set'
            ? `enter ${latest.reps} ${enteredAt}`
            : `sit-out ${latest.lifter} ${enteredAt}`

        // Act
        const [before, takenBack, enteredAgain, after] = runAfter(session, played, [
          'workouts',
          'take-back',
          again,
          'workouts',
        ])

        // Assert
        expect([takenBack, enteredAgain, after]).toEqual([
          'taken-back',
          latest.kind === 'set' ? 'entered' : 'sat-out',
          before,
        ])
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

  it('should end at the latest set standing, whatever order the exercises were done in', () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesArbitrary, (session, presses) => {
        const played = play(session, presses)

        const [endedAt] = runAfter(session, played, ['ended-at'])

        const lastSet = lastWorkoutsOf(played).entries.findLast(({ kind }) => kind === 'set')
        expect(endedAt).toBe(String(STARTED_AT + (lastSet?.enteredAfterSeconds ?? 0)))
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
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
      // A sit-out after every set asked for.
      `decode-workout 0 5 1 ${bytes.slice(2).join(' ')}`,
      // A set past the count, and a set at an exercise the session lacks.
      `decode-workout 0 ${withByte(9, 5)}`,
      `decode-workout 0 ${withByte(exerciseBytes, 1)}`,
      'workouts',
    ])

    // Assert
    expect(results).toEqual([
      'decoded',
      ...Array.from({ length: 9 }, () => 'rejected untouched'),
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
      // confirmation that is neither yes nor no, one for workouts under way,
      // and a chosen exercise past the session's one.
      `decode-progress ${withByte(0, (bytes[0] ?? 0) + 1)}`,
      `decode-progress ${withByte(9, 0)}`,
      `decode-progress ${withByte(9, 3)}`,
      `decode-progress ${bytes.slice(1).join(' ')}`,
      `decode-progress ${withByte(14, 2)}`,
      `decode-progress ${withByte(15, 1)}`,
      `decode-progress ${withByte(16, 2)}`,
      'decode-progress',
      'phase',
      `decode-progress ${progress}`,
      'workouts',
    ])

    // Assert
    expect(inOtherSession[0]).toBe('rejected')
    expect(inOtherSession[1]).toMatch(/^not-started 0 /)
    expect(results.slice(0, 10)).toEqual([
      ...Array.from({ length: 8 }, () => 'rejected'),
      'not-started',
      'decoded',
    ])
    expect(results[10]).toMatch(new RegExp(`^underway ${STARTED_AT} `))
  })
})

// What earlier builds persisted: the progress cut short, under their version's
// number.
describe('the progress of an earlier version', () => {
  /** Each earlier version and its size, the first version first. */
  const earlierVersions = (): ReadonlyArray<{
    readonly version: number
    readonly size: number
  }> => {
    const [versionOne = 0, sizeOfOne = 0, versionTwo = 0, sizeOfTwo = 0] =
      runScenario(PAIR_AT_SQUAT, ['earlier-progress-versions'])[0]?.split(' ').map(Number) ?? []
    return [
      { version: versionOne, size: sizeOfOne },
      { version: versionTwo, size: sizeOfTwo },
    ]
  }

  it('should be versions 1 and 2, of 14 and 16 bytes', () => {
    expect(earlierVersions()).toEqual([
      { version: 1, size: 14 },
      { version: 2, size: 16 },
    ])
  })

  it.each([
    ['under way', [`choose 1 ${STARTED_AT + 130}`]],
    ['finished', [`choose 1 ${STARTED_AT + 130}`, 'finish', 'mark-received 0']],
  ])(
    'should be read, %s, as nothing where it ends: no exercise chosen, and in version 1 no workout confirmed',
    (_, lastSteps) => {
      const progress =
        runScenario(PAIR_AT_SQUAT_THEN_BENCH, [
          `start ${STARTED_AT}`,
          `enter 5 ${STARTED_AT + 60}`,
          `enter 5 ${STARTED_AT + 120}`,
          ...lastSteps,
          'progress',
        ])
          .at(-1)
          ?.split(' ')
          .map(Number) ?? []
      const [currentVersion = 0] = progress

      for (const { version, size } of earlierVersions()) {
        const asVersion = [version, ...progress.slice(1, size)]
        const results = runScenario(PAIR_AT_SQUAT_THEN_BENCH, [
          `decode-progress ${asVersion.join(' ')}`,
          'progress',
          // Another version's length.
          `decode-progress ${asVersion.join(' ')} 0`,
          `decode-progress ${[version, ...progress.slice(1)].join(' ')}`,
        ])

        const readAs = progress.map((byte, offset) => (offset < size ? byte : 0))
        expect(readAs).not.toEqual(progress)
        expect(results).toEqual([
          'decoded',
          [currentVersion, ...readAs.slice(1)].join(' '),
          'rejected',
          'rejected',
        ])
      }
    }
  )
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
