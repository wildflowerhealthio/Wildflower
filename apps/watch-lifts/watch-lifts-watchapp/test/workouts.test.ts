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
  exerciseUnderWay,
  hasSetsLeft,
  lastWorkoutsOf,
  type ModelEntry,
  type ModelTurn,
  modelTurn,
  plannedAt,
  play,
  pressesArbitrary,
  pressesWithNoChoiceArbitrary,
  pressesWithWarmUpsArbitrary,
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
      join(packageDir, 'src/c/heart-rate-trace.c'),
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

const PAIR_AT_SQUAT = sessionOf(['Salk', 'Curie'], [SQUAT])
const PAIR_AT_SQUAT_THEN_BENCH = sessionOf(['Salk', 'Curie'], [SQUAT, BENCH_PRESS])

const SALK_ALONE_AT_SQUAT = sessionOf(['Salk'], [{ ...SQUAT, planned: [fiveByFive(60)] }])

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
  if (last.kind === 'sit-out') {
    return `sit-out ${last.exercise} ${last.lifter}`
  }
  if (last.kind === 'warm-up') {
    return `warm-up ${last.exercise} ${last.lifter} ${last.tookSeconds}`
  }
  return `set ${last.exercise} ${last.lifter} ${setNumberOf(entries, entries.length - 1)} ${last.reps}`
}

/** The persisted bytes of each lifter's workout, from what the driver's `workouts` step prints. */
const workoutBytesOf = (workoutsText: string): ReadonlyArray<string> =>
  workoutsText.split(' | ').slice(1)

describe('workouts_turn', () => {
  it('should have no turn before start is pressed', () => {
    expect(runScenario(PAIR_AT_SQUAT, ['phase', 'turn'])).toEqual(['not-started', 'none'])
  })

  it('should alternate two lifters from set 1, the first lifter first while neither has gone first', () => {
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
    const alone = sessionOf(['Salk'], [{ ...SQUAT, planned: [{ load: 60, sets: 3, reps: 5 }] }])

    const results = runScenario(alone, turnsWhileEntering(3))

    expect(turnsOf(results)).toEqual(['0 0 0', '0 0 1', '0 0 2', 'none'])
  })

  it('should let the lifter with more sets finish them alone: first, second, second, second', () => {
    const results = runScenario(sessionOf(['Salk', 'Curie'], [DEADLIFT]), turnsWhileEntering(4))

    expect(turnsOf(results)).toEqual(['0 0 0', '0 1 0', '0 1 1', '0 1 2', 'none'])
  })

  it("should give every turn to the other lifter at an exercise one's planned workout lacks", () => {
    const session = sessionOf(
      ['Salk', 'Curie'],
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
    const session = sessionOf(['Salk', 'Curie'], [DEADLIFT, SQUAT])

    const results = runScenario(session, turnsWhileEntering(5))

    expect(turnsOf(results)).toEqual(['0 0 0', '0 1 0', '0 1 1', '0 1 2', '1 0 0', '1 1 0'])
  })

  /** A set of `lifter`'s, started and ended whether or not the turn is theirs. */
  const setOf = (lifter: number, minute: number): ReadonlyArray<string> => [
    `start-set-of ${lifter} ${STARTED_AT + 60 * minute}`,
    `enter 5 ${STARTED_AT + 60 * minute + 30}`,
  ]

  it('should keep the order of an exercise as its first set began it, and offer it at the next', () => {
    const session = sessionOf(['Salk', 'Curie'], [SQUAT, BENCH_PRESS])

    const results = runScenario(session, [
      `start ${STARTED_AT}`,
      ...setOf(1, 1),
      'turn',
      `enter 5 ${STARTED_AT + 120}`,
      'turn',
      `choose 1 ${STARTED_AT + 130}`,
      'turn',
      // Salk first at Bench Press, and Squat's order as it was.
      ...setOf(0, 3),
      ...setOf(1, 4),
      'turn',
      `choose 0 ${STARTED_AT + 300}`,
      'turn',
    ])

    expect(results.filter((result) => /^\d/.test(result))).toEqual([
      '0 0 0',
      '0 1 1',
      '1 1 0',
      '1 0 1',
      '0 1 1',
    ])
  })

  it('should give the turn to the lifter with fewer sets after one went twice', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      ...setOf(0, 1),
      ...setOf(0, 2),
      'turn',
      ...setOf(1, 3),
      'turn',
      ...setOf(1, 4),
      'turn',
    ])

    expect(results.filter((result) => /^\d/.test(result))).toEqual(['0 1 0', '0 1 1', '0 0 2'])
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

  it('should follow the turn rule through any presses, warm-ups among them, and never give a turn to a lifter with no set left', () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesWithWarmUpsArbitrary, (session, presses) => {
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

describe('workouts_enter_set', () => {
  it('should enter a short set, down to no rep made, and one of more reps than asked for, up to the most a set can be', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 100 ${STARTED_AT + 60}`,
      `enter 4 ${STARTED_AT + 60}`,
      `enter 0 ${STARTED_AT + 120}`,
      'last-entry',
      `enter 6 ${STARTED_AT + 180}`,
      'last-entry',
      `enter 99 ${STARTED_AT + 240}`,
      'last-entry',
      'turn',
    ])

    expect(results).toEqual([
      'started',
      'refused',
      'entered',
      'entered',
      'set 0 1 0 0',
      'entered',
      'set 0 0 1 6',
      'entered',
      'set 0 1 1 99',
      '0 0 2',
    ])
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

describe('workouts_start_set', () => {
  it("should put the turn's set under way until it is entered, with how long it took and who had the watch on", () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      'started-set',
      `start-set ${STARTED_AT + 20}`,
      'started-set',
      'turn',
      `enter 5 ${STARTED_AT + 60}`,
      'started-set',
      `start-set ${STARTED_AT + 100}`,
      `enter 5 ${STARTED_AT + 131}`,
      'facts 0 0 0',
      'facts 0 1 0',
    ])

    expect(results.slice(1)).toEqual([
      'none',
      'set-started',
      `0 0 0 ${STARTED_AT + 20}`,
      '0 0 0',
      'entered',
      'none',
      'set-started',
      'entered',
      '40 its-lifter',
      '31 the-other',
    ])
  })

  it("should put either lifter's set under way, and enter, cancel or sit out that one", () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      'turn',
      `start-set-of 1 ${STARTED_AT + 20}`,
      'started-set',
      'turn',
      `start-set-of 0 ${STARTED_AT + 25}`,
      'cancel-set-start',
      'turn',
      `start-set-of 1 ${STARTED_AT + 30}`,
      `enter 4 ${STARTED_AT + 60}`,
      'last-entry',
      'facts 0 1 0',
      `start-set-of 1 ${STARTED_AT + 70}`,
      `sit-out 1 ${STARTED_AT + 80}`,
      'started-set',
      'turn',
      `start-set-of 1 ${STARTED_AT + 90}`,
      `start-set-of 2 ${STARTED_AT + 90}`,
    ])

    expect(results.slice(1)).toEqual([
      '0 0 0',
      'set-started',
      `0 1 0 ${STARTED_AT + 20}`,
      '0 1 0',
      'refused',
      'cancelled',
      '0 0 0',
      'set-started',
      'entered',
      'set 0 1 0 4',
      '30 the-other',
      'set-started',
      'sat-out',
      'none',
      '0 0 0',
      'refused',
      'refused',
    ])
  })

  it.each([
    ['two quick presses after the fact', 0, 0],
    ['4 seconds', 4, 0],
    ['5 seconds', 5, 5],
    ['255 seconds', 255, 255],
    ['256 seconds, its end forgotten', 256, 0],
    ['a clock set back', -30, 0],
  ])('should keep how long a set took, or that it is not known: %s', (_, seconds, tookSeconds) => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `start-set ${STARTED_AT + 60}`,
      `enter 5 ${STARTED_AT + 60 + seconds}`,
      'facts 0 0 0',
      'last-entry',
    ])

    expect(results.slice(3)).toEqual([`${tookSeconds} its-lifter`, 'set 0 0 0 5'])
  })

  it('should not keep how long a set took once a clock set back has moved its entry', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `start-set ${STARTED_AT + 1160}`,
      `enter 5 ${STARTED_AT + 1200}`,
      // The clock ten minutes back.
      `start-set ${STARTED_AT + 720}`,
      `enter 5 ${STARTED_AT + 760}`,
      `start-set ${STARTED_AT + 900}`,
      `enter 5 ${STARTED_AT + 940}`,
      // Past the entries again.
      `start-set ${STARTED_AT + 1300}`,
      `enter 5 ${STARTED_AT + 1330}`,
      'facts 0 0 0',
      'facts 0 1 0',
      'facts 0 0 1',
      'facts 0 1 1',
    ])

    expect(results.slice(-4)).toEqual([
      '40 its-lifter',
      '0 the-other',
      '0 its-lifter',
      '30 the-other',
    ])
  })

  it.each([
    ['before the last set was entered', 1200, 1190],
    ['before the workouts started', 0, -10],
  ])(
    'should not keep how long a set took that a clock set back starts %s, though it ends after',
    (_, setBeforeAt, startedAt) => {
      const results = runScenario(PAIR_AT_SQUAT, [
        `start ${STARTED_AT}`,
        `enter 5 ${STARTED_AT + setBeforeAt}`,
        `start-set ${STARTED_AT + startedAt}`,
        `enter 5 ${STARTED_AT + startedAt + 40}`,
        `start-set ${STARTED_AT + startedAt + 40}`,
        `enter 5 ${STARTED_AT + startedAt + 80}`,
        'facts 0 1 0',
        'facts 0 0 1',
      ])

      expect(results.slice(-2)).toEqual(['0 the-other', '40 its-lifter'])
    }
  )

  it("should keep a set over the clock's own seconds when it was set forward during it, and as not known past the longest", () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      // 40 seconds, and the clock 60 on; then 40 seconds, and an hour on.
      `start-set ${STARTED_AT + 100}`,
      `enter 5 ${STARTED_AT + 200}`,
      `start-set ${STARTED_AT + 300}`,
      `enter 5 ${STARTED_AT + 3940}`,
      'facts 0 0 0',
      'facts 0 1 0',
    ])

    expect(results.slice(-2)).toEqual(['100 its-lifter', '0 the-other'])
  })

  it('should keep neither for a set entered without a start', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      'facts 0 0 0',
    ])

    expect(results[2]).toBe('0 not-known')
  })

  it('should refuse a second start, a start with no turn, and one timed out', () => {
    const oneSet = sessionOf(['Salk'], [{ ...SQUAT, planned: [{ load: 60, sets: 1, reps: 5 }] }])

    const results = runScenario(oneSet, [
      `start-set ${STARTED_AT}`,
      `start ${STARTED_AT}`,
      `start-set ${STARTED_AT + TWELVE_HOURS_IN_SECONDS + 1}`,
      `start-set ${STARTED_AT + 60}`,
      `start-set ${STARTED_AT + 70}`,
      'started-set',
      `enter 5 ${STARTED_AT + 90}`,
      `start-set ${STARTED_AT + 100}`,
    ])

    expect(results).toEqual([
      'refused',
      'started',
      'refused',
      'set-started',
      'refused',
      `0 0 0 ${STARTED_AT + 60}`,
      'entered',
      'refused',
    ])
  })

  it('should leave the workouts as they were once the start is cancelled', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      'progress',
      'cancel-set-start',
      `start-set ${STARTED_AT + 90}`,
      'cancel-set-start',
      'progress',
      'started-set',
    ])

    expect(results.slice(3)).toEqual(['refused', 'set-started', 'cancelled', results[2], 'none'])
  })

  it("should end with a sit-out of its lifter, and go on through the other's", () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `start-set ${STARTED_AT + 60}`,
      `sit-out 1 ${STARTED_AT + 70}`,
      'started-set',
      `sit-out 0 ${STARTED_AT + 80}`,
      'started-set',
    ])

    expect(results.slice(2)).toEqual(['sat-out', `0 0 0 ${STARTED_AT + 60}`, 'sat-out', 'none'])
  })

  it('should let nothing else change until the set is ended or cancelled', () => {
    const results = runScenario(PAIR_AT_SQUAT_THEN_BENCH, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `start-set ${STARTED_AT + 90}`,
      'workouts',
      `choose 1 ${STARTED_AT + 100}`,
      `change-reps 0 0 0 60 4 ${STARTED_AT + 100}`,
      `take-back-set 0 0 0 60 ${STARTED_AT + 100}`,
      `change-wearer 1 ${STARTED_AT + 100}`,
      'workouts',
    ])

    expect(results.slice(4)).toEqual(['refused', 'refused', 'refused', 'refused', results[3]])
  })

  // What a restart finds when the entry was written and the end of its start
  // was not.
  it('should pass over the start of a set that has since been entered, and not bring it back with the set taken back', () => {
    const underWay = [`start ${STARTED_AT}`, `start-set ${STARTED_AT + 60}`]
    const [progress = ''] = runScenario(PAIR_AT_SQUAT, [...underWay, 'progress']).slice(-1)
    const [workouts = ''] = runScenario(PAIR_AT_SQUAT, [
      ...underWay,
      `enter 5 ${STARTED_AT + 90}`,
      'workouts',
    ]).slice(-1)

    const results = runScenario(PAIR_AT_SQUAT, [
      `decode-progress ${progress}`,
      'started-set',
      ...workoutBytesOf(workouts).map((bytes, lifter) => `decode-workout ${lifter} ${bytes}`),
      'started-set',
      'turn',
      `take-back-set 0 0 0 90 ${STARTED_AT + 120}`,
      'started-set',
    ])

    expect(results).toEqual([
      'decoded',
      `0 0 0 ${STARTED_AT + 60}`,
      'decoded',
      'decoded',
      'none',
      '0 1 0',
      'taken-back',
      'none',
    ])
  })
})

describe('a warm-up', () => {
  /** Start, then a pair at Squat warm up in turn, each for a minute. */
  const BOTH_WARMED_UP: ReadonlyArray<string> = [
    `start ${STARTED_AT}`,
    `start-warm-up-of 0 ${STARTED_AT + 10}`,
    `enter-warm-up ${STARTED_AT + 70}`,
    `start-warm-up-of 1 ${STARTED_AT + 80}`,
    `enter-warm-up ${STARTED_AT + 140}`,
  ]

  it('should give the turn to the other lifter’s warm-up, then to whoever warmed up first', () => {
    expect(
      runScenario(PAIR_AT_SQUAT, [
        ...BOTH_WARMED_UP.slice(0, 3),
        'turn',
        'can-warm-up 0',
        'can-warm-up 1',
        ...BOTH_WARMED_UP.slice(3),
        'turn',
        'can-warm-up 1',
        'last-entry',
      ]).slice(2)
    ).toEqual([
      'entered',
      '0 1 0',
      'no',
      'yes',
      'warm-up-started',
      'entered',
      '0 0 0',
      'no',
      'warm-up 0 1 60',
    ])
  })

  it('should give the first set on the tie to whoever warmed up first, the second lifter too', () => {
    expect(
      runScenario(PAIR_AT_SQUAT, [
        `start ${STARTED_AT}`,
        `start-warm-up-of 1 ${STARTED_AT + 10}`,
        `enter-warm-up ${STARTED_AT + 70}`,
        'turn',
        `start-warm-up-of 0 ${STARTED_AT + 80}`,
        `enter-warm-up ${STARTED_AT + 140}`,
        'turn',
        `enter 5 ${STARTED_AT + 200}`,
        'turn',
        `enter 5 ${STARTED_AT + 260}`,
        'turn',
      ]).filter((_, index) => [3, 6, 8, 10].includes(index))
    ).toEqual(['0 0 0', '0 1 0', '0 0 0', '0 1 1'])
  })

  it('should take turns as with sets when one lifter warms up and the other passes', () => {
    expect(
      runScenario(PAIR_AT_SQUAT, [
        `start ${STARTED_AT}`,
        `start-warm-up-of 0 ${STARTED_AT + 10}`,
        `enter-warm-up ${STARTED_AT + 70}`,
        'turn',
        'can-warm-up 1',
        `start-set-of 1 ${STARTED_AT + 80}`,
        `enter 5 ${STARTED_AT + 120}`,
        'turn',
        'can-warm-up 0',
        `enter 5 ${STARTED_AT + 180}`,
        'turn',
        `enter 5 ${STARTED_AT + 240}`,
        'turn',
      ]).filter((_, index) => [3, 4, 7, 8, 10, 12].includes(index))
    ).toEqual(['0 1 0', 'yes', '0 0 0', 'no', '0 1 1', '0 0 1'])
  })

  it('should be offered none to a lifter once they have entered a set at the exercise, nor a second', () => {
    expect(
      runScenario(PAIR_AT_SQUAT, [
        `start ${STARTED_AT}`,
        `enter 5 ${STARTED_AT + 60}`,
        'can-warm-up 0',
        `start-warm-up-of 0 ${STARTED_AT + 70}`,
        'can-warm-up 1',
        `start-warm-up-of 1 ${STARTED_AT + 70}`,
        `enter-warm-up ${STARTED_AT + 130}`,
        `start-warm-up-of 1 ${STARTED_AT + 140}`,
      ]).slice(2)
    ).toEqual(['no', 'refused', 'yes', 'warm-up-started', 'entered', 'refused'])
  })

  it('should be under way as a set is, with no set entered or started meanwhile', () => {
    expect(
      runScenario(PAIR_AT_SQUAT, [
        `start ${STARTED_AT}`,
        `start-warm-up-of 0 ${STARTED_AT + 10}`,
        'started-set',
        `enter 5 ${STARTED_AT + 20}`,
        `start-set-of 1 ${STARTED_AT + 20}`,
        `choose 0 ${STARTED_AT + 20}`,
        'cancel-set-start',
        'started-set',
        'last-entry',
      ]).slice(1)
    ).toEqual([
      'warm-up-started',
      `0 0 0 ${STARTED_AT + 10} warm-up`,
      'refused',
      'refused',
      'refused',
      'cancelled',
      'none',
      'none',
    ])
  })

  it('should leave a set, or another warm-up, started before a warm-up ended by a clock set back with its time not known', () => {
    // A warm-up entered at 300 seconds; the clock set back 100, the first set
    // started at 210 and ended at 320, after the warm-up's entry.
    const afterWarmUp = [
      `start ${STARTED_AT}`,
      `start-warm-up-of 0 ${STARTED_AT + 10}`,
      `enter-warm-up ${STARTED_AT + 300}`,
    ]

    expect(
      runScenario(PAIR_AT_SQUAT, [
        ...afterWarmUp,
        `start-set-of 0 ${STARTED_AT + 210}`,
        `enter 5 ${STARTED_AT + 320}`,
        'facts 0 0 0',
      ]).at(-1)
    ).toBe('0 its-lifter')
    expect(
      runScenario(PAIR_AT_SQUAT, [
        ...afterWarmUp,
        `start-warm-up-of 1 ${STARTED_AT + 210}`,
        `enter-warm-up ${STARTED_AT + 320}`,
        'last-entry',
      ]).at(-1)
    ).toBe('warm-up 0 1 0')
  })

  it('should be kept with how long it took up to an hour, and as not known past it or under 5 seconds', () => {
    const tookAfter = (seconds: number): string | undefined =>
      runScenario(PAIR_AT_SQUAT, [
        `start ${STARTED_AT}`,
        `start-warm-up-of 0 ${STARTED_AT}`,
        `enter-warm-up ${STARTED_AT + seconds}`,
        'last-entry',
      ]).at(-1)

    expect([4, 5, 3600, 3601].map(tookAfter)).toEqual([
      'warm-up 0 0 0',
      'warm-up 0 0 5',
      'warm-up 0 0 3600',
      'warm-up 0 0 0',
    ])
  })

  it('should be taken back, to be taken again, and leave no workout without a set', () => {
    expect(
      runScenario(PAIR_AT_SQUAT, [
        ...BOTH_WARMED_UP.slice(0, 3),
        `take-back-warm-up 0 0 70 ${STARTED_AT + 80}`,
        'can-warm-up 0',
        'turn',
        `change-reps-of-warm-up 0 0 70 5 ${STARTED_AT + 80}`,
        ...BOTH_WARMED_UP.slice(1, 3),
        'finish',
      ]).slice(3)
    ).toEqual([
      'taken-back',
      'yes',
      '0 0 0',
      'refused',
      'warm-up-started',
      'entered',
      'not-started',
    ])
  })
})

describe('workouts_exercise_under_way', () => {
  it('should be the one chosen, or the one of the last entry, until it is done, and none between', () => {
    const session = sessionOf(['Salk', 'Curie'], [DEADLIFT, SQUAT])

    const results = runScenario(session, [
      'exercise-under-way',
      `start ${STARTED_AT}`,
      'exercise-under-way',
      `choose 0 ${STARTED_AT}`,
      'exercise-under-way',
      ...[1, 2, 3, 4].map((minute) => `enter 5 ${STARTED_AT + 60 * minute}`),
      'exercise-under-way',
      `enter 5 ${STARTED_AT + 300}`,
      'exercise-under-way',
      'finish',
      'exercise-under-way',
    ])

    expect(results.filter((result) => /^(\d+|none)$/.test(result))).toEqual([
      'none',
      'none',
      '0',
      'none',
      '1',
      'none',
    ])
  })

  // An earlier build moved on to the next exercise by the turn rule alone.
  it.each([
    ['the very first', [], '0'],
    ['the first at the next exercise', [1, 2, 3, 4], '1'],
  ])(
    'should be that of a set under way, %s, in progress an earlier build kept with no exercise chosen',
    (_, minutes, exercise) => {
      const session = sessionOf(['Salk', 'Curie'], [DEADLIFT, SQUAT])
      const [workouts = '', progress = ''] = runScenario(session, [
        `start ${STARTED_AT}`,
        ...minutes.map((minute) => `enter 5 ${STARTED_AT + 60 * minute}`),
        `start-set ${STARTED_AT + 300}`,
        'workouts',
        'progress',
      ]).slice(-2)
      expect(progress.split(' ')[16]).toBe('0')

      const results = runScenario(session, [
        `decode-progress ${progress}`,
        ...workoutBytesOf(workouts).map((bytes, lifter) => `decode-workout ${lifter} ${bytes}`),
        'exercise-under-way',
      ])

      expect(results.at(-1)).toBe(exercise)
    }
  )
})

describe('workouts_change_wearer', () => {
  it('should be who has the watch on for the sets started from then on, those before keeping theirs', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      'wearer',
      `start ${STARTED_AT}`,
      'wearer',
      `start-set ${STARTED_AT + 10}`,
      `enter 5 ${STARTED_AT + 60}`,
      `change-wearer 1 ${STARTED_AT + 70}`,
      'wearer',
      `start-set ${STARTED_AT + 80}`,
      `enter 5 ${STARTED_AT + 120}`,
      `change-reps 0 0 0 60 4 ${STARTED_AT + 130}`,
      'facts 0 0 0',
      'facts 0 1 0',
      `change-wearer 2 ${STARTED_AT + 130}`,
    ])

    expect(results).toEqual([
      'none',
      'started',
      '0',
      'set-started',
      'entered',
      'changed',
      '1',
      'set-started',
      'entered',
      'changed',
      '50 its-lifter',
      '40 its-lifter',
      'refused',
    ])
  })

  it('should be a lifter alone, whatever is kept', () => {
    expect(
      runScenario(sessionOf(['Salk'], [{ ...SQUAT, planned: [fiveByFive(60)] }]), ['wearer'])
    ).toEqual(['0'])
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
    const results = runScenario(sessionOf(['Salk', 'Curie'], [DEADLIFT]), [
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
    const session = sessionOf(['Salk', 'Curie'], [DEADLIFT, SQUAT])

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
    const session = sessionOf(['Salk', 'Curie'], [SQUAT, DEADLIFT, BENCH_PRESS])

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
    const session = sessionOf(['Salk', 'Curie'], [DEADLIFT, SQUAT])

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

/** An exercise's bytes in a persisted workout: the counts and the wearers, then each of 8 sets, then the warm-up. */
const EXERCISE_BYTES = 6 + 4 * 8 + 4

/** The same in version 2, with no warm-up. */
const VERSION_2_EXERCISE_BYTES = 6 + 4 * 8

/** The workout bytes `entries` should be persisted as for `lifter`, written from workouts-persisted.h's layout. */
const expectedWorkoutBytes = (entries: ReadonlyArray<ModelEntry>, lifter: number): string => {
  const secondsBytes = (seconds: number): ReadonlyArray<number> => [seconds % 256, seconds >> 8]
  const exerciseBytes = Array.from({ length: 6 }, (_, exercise) => {
    const atExercise = entries.filter(
      (entry) => entry.exercise === exercise && entry.lifter === lifter
    )
    const sets = atExercise.flatMap((entry) => (entry.kind === 'set' ? [entry] : []))
    const bitsOfSetsWornBy = (wearer: 'its-lifter' | 'the-other'): number =>
      sets.reduce((bits, set, index) => bits + (set.wearer === wearer ? 2 ** index : 0), 0)
    const satOut = atExercise.find(({ kind }) => kind === 'sit-out')
    const warmUp = atExercise.find((entry) => entry.kind === 'warm-up')
    const bytes = [
      sets.length,
      (satOut === undefined ? 0 : 1) + (warmUp === undefined ? 0 : 2),
      ...secondsBytes(satOut?.enteredAfterSeconds ?? 0),
      bitsOfSetsWornBy('its-lifter'),
      bitsOfSetsWornBy('the-other'),
      ...sets.flatMap((set) => [
        ...secondsBytes(set.enteredAfterSeconds),
        set.reps,
        set.tookSeconds,
      ]),
    ]
    const warmUpBytes = [
      ...secondsBytes(warmUp?.enteredAfterSeconds ?? 0),
      ...secondsBytes(warmUp?.kind === 'warm-up' ? warmUp.tookSeconds : 0),
    ]
    return [
      ...bytes,
      ...Array.from({ length: EXERCISE_BYTES - bytes.length - warmUpBytes.length }, () => 0),
      ...warmUpBytes,
    ]
  })
  return [3, ...exerciseBytes.flat()].join(' ')
}

describe('workouts_change_reps', () => {
  it('should change the reps of a set at any exercise, from 0 to past the reps asked for, and refuse more than a set can be', () => {
    const session = sessionOf(['Salk', 'Curie'], [DEADLIFT, SQUAT])

    const results = runScenario(session, [
      ...turnsWhileEntering(5),
      `change-reps 0 1 1 180 0 ${STARTED_AT + 400}`,
      `change-reps 1 0 0 300 4 ${STARTED_AT + 400}`,
      `change-reps 0 1 1 180 100 ${STARTED_AT + 400}`,
      `change-reps 0 1 0 120 12 ${STARTED_AT + 400}`,
      'entered-reps 0 1',
      'last-entry',
      'turn',
    ])

    expect(results.slice(-7)).toEqual([
      'changed',
      'changed',
      'refused',
      'changed',
      '12 0 5',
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
    const results = runScenario(SALK_ALONE_AT_SQUAT, [
      ...FIVE_FOUR_AND_THREE_REPS,
      `take-back-set 0 0 0 60 ${STARTED_AT + 240}`,
      `change-reps 0 0 0 60 1 ${STARTED_AT + 250}`,
      'entered-reps 0 0',
      `change-reps 0 0 0 120 1 ${STARTED_AT + 260}`,
      'entered-reps 0 0',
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
    const session = sessionOf(['Salk', 'Curie'], [DEADLIFT, SQUAT])

    const results = runScenario(session, [
      `start ${STARTED_AT}`,
      ...[5, 5, 3, 4, 5].map((reps, index) => `enter ${reps} ${STARTED_AT + 60 * (index + 1)}`),
      `take-back-set 0 1 1 180 ${STARTED_AT + 400}`,
      'turn',
      'last-entry',
      'entered-reps 0 1',
    ])

    // Curie's third deadlift set, 4 reps at 240 seconds, is now her second.
    expect(results.slice(6, 9)).toEqual(['taken-back', '1 1 0', 'set 1 0 0 5'])
    expect(results[9]).toBe('5 4 -')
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
    const session = sessionOf(['Salk', 'Curie'], [SQUAT, DEADLIFT])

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
    const results = runScenario(SALK_ALONE_AT_SQUAT, [
      ...FIVE_FOUR_AND_THREE_REPS,
      `take-back-set 0 0 0 60 ${STARTED_AT + 240}`,
      `take-back-set 0 0 0 60 ${STARTED_AT + 250}`,
      'entered-reps 0 0',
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

  it('should hold, after any presses, the entries standing and nothing else, each set with how long it took and who had the watch on, each warm-up with how long it took', () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesWithWarmUpsArbitrary, (session, presses) => {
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

  it('should leave the exercise under way for an earlier entry, and return to the exercise of the latest, or of any while none is under way', () => {
    fc.assert(
      fc.property(enteredArbitrary, ({ session, played, workouts, index }) => {
        const { entries } = workouts
        const results = runAfter(session, played, [
          takeBackStep(entries, index, STARTED_AT),
          'turn',
        ])

        const [answer, turnAfter = ''] = results
        const isLatest = index === entries.length - 1
        const expectedExercise =
          (isLatest ? null : exerciseUnderWay(session, workouts)) ?? entries[index]?.exercise
        expect(answer).toBe('taken-back')
        // A set of a lifter who then sat out gives nobody a set back.
        fc.pre(
          expectedExercise !== undefined &&
            session.lifters.some((_, lifter) =>
              hasSetsLeft(session, entries.toSpliced(index, 1), expectedExercise, lifter)
            )
        )
        expect(turnAfter.split(' ')[0]).toBe(String(expectedExercise))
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
    const results = runScenario(sessionOf(['Salk', 'Curie'], [DEADLIFT, SQUAT]), [
      ...turnsWhileEntering(7),
      'entered-set-count 0',
      'entered-set-count 1',
    ])

    expect(results.slice(-2)).toEqual(['3', '4'])
  })
})

describe('the persisted workouts', () => {
  it('should fit each in one persist value', () => {
    const [workoutSize = 0, , progressSize = 0] =
      runScenario(PAIR_AT_SQUAT, ['sizes'])[0]?.split(' ').map(Number) ?? []

    expect(workoutSize).toBeGreaterThan(0)
    expect(workoutSize).toBeLessThanOrEqual(PERSIST_VALUE_MAX_BYTES)
    expect(progressSize).toBeGreaterThan(0)
    expect(progressSize).toBeLessThanOrEqual(PERSIST_VALUE_MAX_BYTES)
  })

  it('should lay a workout out by exercise: the count, the sit-out, the wearers, then each set', () => {
    const [workouts = ''] = runScenario(PAIR_AT_SQUAT_THEN_BENCH, [
      `start ${STARTED_AT}`,
      `start-set ${STARTED_AT + 20}`,
      `enter 5 ${STARTED_AT + 60}`,
      `start-set ${STARTED_AT + 298}`,
      `enter 4 ${STARTED_AT + 300}`,
      `sit-out 1 ${STARTED_AT + 301}`,
      'workouts',
    ]).slice(-1)
    const zeros = (count: number): ReadonlyArray<number> => Array.from({ length: count }, () => 0)
    const restOfWorkout = zeros(EXERCISE_BYTES - 10 + 5 * EXERCISE_BYTES)

    expect(workouts.split(' | ')).toEqual([
      `underway ${STARTED_AT}`,
      // One set at 60 seconds, the watch on its lifter: 5 reps, 40 seconds.
      [3, 1, 0, 0, 0, 1, 0, 60, 0, 5, 40, ...restOfWorkout].join(' '),
      // One set at 300 seconds, 44 + 256, the watch on the other lifter: 4
      // reps, too quick to time. Sat out at 301.
      [3, 1, 1, 45, 1, 0, 1, 44, 1, 4, 0, ...restOfWorkout].join(' '),
    ])
  })

  it('should lay a warm-up out after the sets, its bit beside the sit-out’s', () => {
    const [workouts = ''] = runScenario(PAIR_AT_SQUAT_THEN_BENCH, [
      `start ${STARTED_AT}`,
      `start-warm-up-of 0 ${STARTED_AT + 20}`,
      `enter-warm-up ${STARTED_AT + 320}`,
      'workouts',
    ]).slice(-1)
    const zeros = (count: number): ReadonlyArray<number> => Array.from({ length: count }, () => 0)

    expect(workouts.split(' | ')).toEqual([
      `underway ${STARTED_AT}`,
      // Entered at 320 seconds, 64 + 256, having taken 300, 44 + 256.
      [3, 0, 2, ...zeros(EXERCISE_BYTES - 6), 64, 1, 44, 1, ...zeros(5 * EXERCISE_BYTES)].join(' '),
      [3, ...zeros(6 * EXERCISE_BYTES)].join(' '),
    ])
  })

  it('should come back from their bytes as they were, each within one persist value', () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesWithWarmUpsArbitrary, (session, presses) => {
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

  it('should say whose set is under way in the progress, in turn or out of it, in the bytes version 4 had too', () => {
    const progressOf = (lifter: number): ReadonlyArray<number> =>
      runScenario(PAIR_AT_SQUAT, [
        `start ${STARTED_AT}`,
        `start-set-of ${lifter} ${STARTED_AT}`,
        'progress',
      ])
        .at(-1)
        ?.split(' ')
        .map(Number) ?? []
    // 1,800,000,000, low byte first.
    const startedAt = [0, 0xd2, 0x49, 0x6b]
    const progressIn = (version: number, lifter: number): ReadonlyArray<number> => {
      const sessionId = [0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef]
      const received = [0, 0]
      const chosenExerciseAndWearer = [0, 1]
      return [
        version,
        ...sessionId,
        1,
        ...startedAt,
        ...received,
        ...chosenExerciseAndWearer,
      ].concat([1, 0, lifter, 0], startedAt)
    }
    const version4 = (lifter: number): ReadonlyArray<number> => progressIn(4, lifter)

    expect([progressOf(0), progressOf(1)]).toEqual([progressIn(5, 0), progressIn(5, 1)])
    expect(
      runScenario(PAIR_AT_SQUAT, [
        `decode-progress ${version4(1).join(' ')}`,
        'started-set',
        'turn',
      ])
    ).toEqual(['decoded', `0 1 0 ${STARTED_AT}`, '0 1 0'])
  })

  it('should say whose warm-up is under way in the progress, and read none from version 4', () => {
    const [progress = ''] = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `start-warm-up-of 1 ${STARTED_AT}`,
      'progress',
    ]).slice(-1)
    const bytes = progress.split(' ').map(Number)

    expect(bytes.slice(18, 22)).toEqual([2, 0, 1, 0])
    expect(
      runScenario(PAIR_AT_SQUAT, [
        `decode-progress ${progress}`,
        'started-set',
        `decode-progress ${[4, ...bytes.slice(1)].join(' ')}`,
        // A warm-up before a lifter's second set.
        `decode-progress ${bytes.with(21, 1).join(' ')}`,
      ])
    ).toEqual(['decoded', `0 1 0 ${STARTED_AT} warm-up`, 'rejected', 'rejected'])
  })

  it('should refuse a workout the session does not ask the lifter for, leaving the workout as it was', () => {
    // Arrange: one set of 5 reps entered at the first exercise.
    const [, , workouts = ''] = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      'workouts',
    ])
    const bytes = (workoutBytesOf(workouts)[0] ?? '').split(' ').map(Number)
    const withBytes = (offset: number, ...values: ReadonlyArray<number>): string =>
      bytes.toSpliced(offset, values.length, ...values).join(' ')
    /** Where the first exercise's warm-up is. */
    const warmUpOffset = 1 + VERSION_2_EXERCISE_BYTES

    // Act
    const results = runScenario(PAIR_AT_SQUAT, [
      `decode-workout 0 ${bytes.join(' ')}`,
      `decode-workout 0 ${bytes.slice(1).join(' ')}`,
      `decode-workout 0 ${[...bytes, 0].join(' ')}`,
      // More sets than asked for.
      `decode-workout 0 ${withBytes(1, 6)}`,
      // More reps than a set can be.
      `decode-workout 0 ${withBytes(9, 100)}`,
      // A bit of [1] that is neither the sit-out's nor the warm-up's, and a
      // time with no sit-out.
      `decode-workout 0 ${withBytes(2, 4)}`,
      `decode-workout 0 ${withBytes(3, 1)}`,
      // A warm-up's time with no warm-up, one too short to be kept and one too
      // long, an hour and a second, and one at an exercise the session lacks.
      `decode-workout 0 ${withBytes(warmUpOffset, 1)}`,
      `decode-workout 0 ${bytes
        .with(2, 2)
        .with(warmUpOffset + 2, 4)
        .join(' ')}`,
      `decode-workout 0 ${bytes
        .with(2, 2)
        .with(warmUpOffset + 2, 0x11)
        .with(warmUpOffset + 3, 0x0e)
        .join(' ')}`,
      `decode-workout 0 ${withBytes(2 + EXERCISE_BYTES, 2)}`,
      // A sit-out after every set asked for.
      `decode-workout 0 ${withBytes(1, 5, 1)}`,
      // A set past the count, and a set at an exercise the session lacks.
      `decode-workout 0 ${withBytes(13, 5)}`,
      `decode-workout 0 ${withBytes(1 + EXERCISE_BYTES, 1)}`,
      // Another version, a wearer of a set not entered, a set two lifters had
      // the watch on for, and one of fewer seconds than are kept.
      `decode-workout 0 ${withBytes(0, 4)}`,
      `decode-workout 0 ${withBytes(5, 2)}`,
      `decode-workout 0 ${withBytes(5, 1, 1)}`,
      `decode-workout 0 ${withBytes(10, 4)}`,
      'workouts',
    ])

    // Assert
    expect(results).toEqual([
      'decoded',
      ...Array.from({ length: 17 }, () => 'rejected untouched'),
      `not-started 0 | ${bytes.join(' ')} | ${expectedWorkoutBytes([], 1)}`,
    ])
  })

  it('should refuse a workout for a lifter the session lacks', () => {
    const alone = sessionOf(['Salk'], [{ ...SQUAT, planned: [fiveByFive(60)] }])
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
      // a chosen exercise past the session's one, a wearer past its two, and a
      // started set that is neither, has none and is told, is at an exercise or
      // of a lifter the session lacks, or is of finished workouts.
      `decode-progress ${withByte(0, (bytes[0] ?? 0) + 1)}`,
      `decode-progress ${withByte(9, 0)}`,
      `decode-progress ${withByte(9, 3)}`,
      `decode-progress ${bytes.slice(1).join(' ')}`,
      `decode-progress ${withByte(14, 2)}`,
      `decode-progress ${withByte(15, 1)}`,
      `decode-progress ${withByte(16, 2)}`,
      `decode-progress ${withByte(17, 3)}`,
      `decode-progress ${withByte(18, 3)}`,
      `decode-progress ${withByte(25, 1)}`,
      `decode-progress ${[...bytes.slice(0, 18), 1, 1, ...bytes.slice(20)].join(' ')}`,
      `decode-progress ${[...bytes.slice(0, 18), 1, 0, 2, ...bytes.slice(21)].join(' ')}`,
      `decode-progress ${[...bytes.slice(0, 9), 2, ...bytes.slice(10, 18), 1, ...bytes.slice(19)].join(' ')}`,
      'decode-progress',
      'phase',
      `decode-progress ${progress}`,
      'workouts',
    ])

    // Assert
    expect(inOtherSession[0]).toBe('rejected')
    expect(inOtherSession[1]).toMatch(/^not-started 0 /)
    expect(results.slice(0, 16)).toEqual([
      ...Array.from({ length: 14 }, () => 'rejected'),
      'not-started',
      'decoded',
    ])
    expect(results[16]).toMatch(new RegExp(`^underway ${STARTED_AT} `))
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
    const numbers =
      runScenario(PAIR_AT_SQUAT, ['earlier-progress-versions'])[0]?.split(' ').map(Number) ?? []
    return numbers.flatMap((version, index) =>
      index % 2 === 0 ? [{ version, size: numbers[index + 1] ?? 0 }] : []
    )
  }

  it('should be versions 1, 2 and 3, of 14, 16 and 17 bytes', () => {
    expect(earlierVersions()).toEqual([
      { version: 1, size: 14 },
      { version: 2, size: 16 },
      { version: 3, size: 17 },
    ])
  })

  it.each([
    ['under way', [`choose 1 ${STARTED_AT + 130}`, `start-set ${STARTED_AT + 140}`]],
    ['finished', [`choose 1 ${STARTED_AT + 130}`, 'finish', 'mark-received 0']],
  ])(
    'should be read, %s, as nothing where it ends: no wearer and no set under way, before version 3 no exercise chosen, and in version 1 no workout confirmed',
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

// Version 1 has no version byte, no wearers, and sets of 3 bytes; version 2
// has no warm-ups.
describe('a workout as an earlier build persisted it', () => {
  /** `bytes` of this version as version 2 lays the same entries out, which have no warm-up. */
  const asVersion2 = (bytes: ReadonlyArray<number>): ReadonlyArray<number> => [
    2,
    ...Array.from({ length: 6 }, (_, exercise) =>
      bytes.slice(1 + exercise * EXERCISE_BYTES).slice(0, VERSION_2_EXERCISE_BYTES)
    ).flat(),
  ]

  /** `bytes` of this version as version 1 lays the same entries out. */
  const asVersion1 = (bytes: ReadonlyArray<number>): ReadonlyArray<number> =>
    Array.from({ length: 6 }, (_, exercise) => {
      const exerciseBytes = bytes.slice(1 + exercise * EXERCISE_BYTES).slice(0, EXERCISE_BYTES)
      const sets = Array.from({ length: 8 }, (_set, set) =>
        exerciseBytes.slice(6 + 4 * set).slice(0, 3)
      )
      return [...exerciseBytes.slice(0, 4), ...sets.flat()]
    }).flat()

  it('should decode with every entry as it was, and how long each set took and its wearer not known', () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesArbitrary, (session, presses) => {
        // Arrange: sets entered with no start are kept with neither known.
        const [workouts = '', sizes = ''] = runAfter(session, play(session, presses), [
          'workouts',
          'sizes',
        ])
        const workoutBytes = workoutBytesOf(workouts).map((bytes) => bytes.split(' ').map(Number))
        const earlier = workoutBytes.map(asVersion1)

        // Act
        const results = runScenario(session, [
          ...earlier.map((bytes, lifter) => `decode-workout ${lifter} ${bytes.join(' ')}`),
          'workouts',
        ])

        // Assert
        expect(earlier.map(({ length }) => String(length))).toEqual(
          earlier.map(() => sizes.split(' ')[1])
        )
        expect(results.slice(0, -1)).toEqual(earlier.map(() => 'decoded'))
        expect(workoutBytesOf(results.at(-1) ?? '')).toEqual(workoutBytesOf(workouts))
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })

  it('should decode version 2 with every entry as it was and no warm-up, and refuse one there', () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesArbitrary, (session, presses) => {
        // Arrange
        const [workouts = ''] = runAfter(session, play(session, presses), ['workouts'])
        const earlier = workoutBytesOf(workouts).map((bytes) =>
          asVersion2(bytes.split(' ').map(Number))
        )

        // Act
        const results = runScenario(session, [
          ...earlier.map((bytes, lifter) => `decode-workout ${lifter} ${bytes.join(' ')}`),
          'workouts',
          `decode-workout 0 ${(earlier[0] ?? []).with(2, 2).join(' ')}`,
        ])

        // Assert
        expect(results.slice(0, -2)).toEqual(earlier.map(() => 'decoded'))
        expect(workoutBytesOf(results.at(-2) ?? '')).toEqual(workoutBytesOf(workouts))
        expect(results.at(-1)).toBe('rejected untouched')
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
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
