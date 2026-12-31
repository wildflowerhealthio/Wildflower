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

// state.c holds the session the watch shows and the workouts entered in it,
// and keeps both in persist storage.
// It includes pebble.h, so buildHostCDriver builds it against the stand-in in
// pebble-stand-in/, whose persist storage state-driver.c keeps in memory for
// one scenario (one driver command line) at a time. Sessions go in and come
// out as the wire bytes the phone sends.
const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')

let driver: HostCDriver

beforeAll(() => {
  driver = buildHostCDriver({
    name: 'watch-lifts-state',
    sources: [
      join(packageDir, 'test/state-driver.c'),
      join(packageDir, 'src/c/state.c'),
      join(packageDir, 'src/c/rest-vibration.c'),
      join(packageDir, 'src/c/rest.c'),
      join(packageDir, 'src/c/workout-log.c'),
      join(packageDir, 'src/c/log-view.c'),
      join(packageDir, 'src/c/log-layout.c'),
      join(packageDir, 'src/c/windows/appear-guard.c'),
      join(packageDir, 'src/c/heart-rate-trace.c'),
      join(packageDir, 'src/c/workouts.c'),
      join(packageDir, 'src/c/workouts-persisted.c'),
      join(packageDir, 'src/c/session-wire.c'),
      join(packageDir, 'src/c/session.c'),
    ],
    includeDirectories: [join(packageDir, 'test/pebble-stand-in')],
  })
})

afterAll(() => {
  driver.dispose()
})

/** Runs `steps` as one scenario and returns each step's output. */
const runScenario = (steps: ReadonlyArray<string>): ReadonlyArray<string> =>
  driver.run(steps.join('; ')).split('; ')

const held = (session: Session.Type): string => `held ${wireText(session)}`

/** state.c's PersistKeySession. */
const PERSIST_KEY_SESSION = 2
/** state.c's keys for the workouts: the progress, then each lifter's workout. */
const PERSIST_KEY_WORKOUTS_PROGRESS = 3
const PERSIST_KEY_WORKOUT_OF_FIRST_LIFTER = 4
const PERSIST_KEY_WORKOUT_OF_SECOND_LIFTER = 5
/** state.h's key for the id of the rest vibration's wakeup. */
const PERSIST_KEY_REST_WAKEUP = 6
/** state.c's key for the id of the session the lifter refused for the workouts under way. */
const PERSIST_KEY_REFUSED_SESSION_ID = 7
/** state.c's key for the name of the lifter last said to have the watch on, which outlives its session. */
const PERSIST_KEY_LAST_WEARER_NAME = 8
/** state.c's key for the first part of the heart rate trace. */
const PERSIST_KEY_HEART_RATE = 9
/** state.c's key for when the session arrived. */
const PERSIST_KEY_SESSION_ARRIVED_AT = 17
/** What taking a session writes. */
const SESSION_KEYS = `${PERSIST_KEY_SESSION_ARRIVED_AT} ${PERSIST_KEY_SESSION}`
/** The key an earlier build kept its table of weights under, as 40 bytes. */
const PERSIST_KEY_OF_EARLIER_WEIGHTS = 1
const EARLIER_WEIGHTS_BYTES = 40

const SESSION: Session.Type = {
  id: '0123456789abcdef',
  unit: '[lb_av]',
  barWeight: 45,
  lifters: [{ name: 'Salk' }, { name: 'Curie' }],
  exercises: [
    {
      exerciseId: 'squat',
      name: 'Squat',
      planned: [
        { load: 60, sets: 5, reps: 5 },
        { load: 65, sets: 5, reps: 5 },
      ],
    },
  ],
}

const OTHER_SESSION: Session.Type = { ...SESSION, id: 'fedcba9876543210' }
const THIRD_SESSION: Session.Type = { ...SESSION, id: '0011223344556677' }

/** One Squat set each, then Bench Press. */
const TWO_EXERCISE_SESSION: Session.Type = {
  ...SESSION,
  exercises: [
    {
      exerciseId: 'squat',
      name: 'Squat',
      planned: [
        { load: 60, sets: 1, reps: 5 },
        { load: 65, sets: 1, reps: 5 },
      ],
    },
    {
      exerciseId: 'bench-press',
      name: 'Bench Press',
      planned: [
        { load: 50, sets: 5, reps: 5 },
        { load: 55, sets: 5, reps: 5 },
      ],
    },
  ],
}

const waiting = (session: Session.Type): string => `waiting ${wireText(session)}`

/** When the scenarios press start, in seconds since the epoch. */
const STARTED_AT = 1_800_000_000
const TWELVE_HOURS_IN_SECONDS = 12 * 60 * 60

/** Start, then `count` sets entered at no reps a minute apart. */
const startAndEnter = (count: number): ReadonlyArray<string> => [
  `start ${STARTED_AT}`,
  ...Array.from({ length: count }, (_, index) => `enter 0 ${STARTED_AT + 60 * (index + 1)}`),
]

const setsAskedFor = (session: Session.Type): number =>
  session.exercises
    .flatMap(({ planned }) => planned)
    .reduce((sets, planned) => sets + (planned?.sets ?? 0), 0)

/** A session with how many of its sets to enter: at least one, and one left, where it has two. */
const sessionPartEnteredArbitrary = sessionArbitrary.chain((session) =>
  fc.record({
    session: fc.constant(session),
    enteredSets: fc.integer({ min: 1, max: Math.max(1, setsAskedFor(session) - 1) }),
  })
)

describe('state_load', () => {
  it('should hold no session before the phone has sent one', () => {
    expect(runScenario(['load', 'keys'])).toEqual(['none', ''])
  })

  it('should hold no session when what is persisted is not a session', () => {
    fc.assert(
      fc.property(fc.nat({ max: 256 }), (size) => {
        expect(runScenario([`persist ${PERSIST_KEY_SESSION} ${size}`, 'restart'])).toEqual([
          'persisted',
          'none',
        ])
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })

  // An installed watch still holds an earlier build's weights under key 1.
  it("should neither read nor touch an earlier build's weights", () => {
    const earlierWeights = Array.from({ length: EARLIER_WEIGHTS_BYTES }, () => 0x7f).join(' ')
    expect(
      runScenario([
        `persist ${PERSIST_KEY_OF_EARLIER_WEIGHTS} ${EARLIER_WEIGHTS_BYTES}`,
        'load',
        `arrive ${wireText(SESSION)}`,
        'restart',
        `persisted ${PERSIST_KEY_OF_EARLIER_WEIGHTS}`,
        'keys',
      ])
    ).toEqual([
      'persisted',
      'none',
      'taken',
      held(SESSION),
      earlierWeights,
      `${PERSIST_KEY_OF_EARLIER_WEIGHTS} ${SESSION_KEYS}`,
    ])
  })
})

describe('state_session_arrived', () => {
  it('should take a first session and keep it across a restart', () => {
    fc.assert(
      fc.property(sessionArbitrary, (session) => {
        expect(runScenario(['load', `arrive ${wireText(session)}`, 'session', 'restart'])).toEqual([
          'none',
          'taken',
          held(session),
          held(session),
        ])
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })

  it('should persist the session as its wire bytes, and beside it when it arrived', () => {
    expect(
      runScenario([
        'load',
        `arrive ${wireText(SESSION)}`,
        'keys',
        `persisted ${PERSIST_KEY_SESSION}`,
      ])
    ).toEqual(['none', 'taken', SESSION_KEYS, wireText(SESSION)])
  })

  it('should know when the session held arrived, across a restart too, the waiting one keeping its own', () => {
    const results = runScenario([
      `arrive-at ${STARTED_AT - 600} ${wireText(SESSION)}`,
      `arrive-at ${STARTED_AT - 60} ${wireText(SESSION)}`,
      'arrived-at',
      'restart',
      'arrived-at',
      ...startAndEnter(1),
      `arrive-at ${STARTED_AT + 90} ${wireText(OTHER_SESSION)}`,
      'arrived-at',
      'take-waiting',
      'arrived-at',
      'restart',
      'arrived-at',
    ])

    const [before, after] = [String(STARTED_AT - 600), String(STARTED_AT + 90)]
    expect(results.filter((result) => /^\d+$/.test(result))).toEqual([
      before,
      before,
      before,
      after,
      after,
    ])
  })

  it('should not know when a session an earlier build kept arrived', () => {
    expect(
      runScenario([
        `persist-bytes ${PERSIST_KEY_SESSION} ${wireText(SESSION)}`,
        'restart',
        'arrived-at',
      ])
    ).toEqual(['persisted', held(SESSION), '0'])
  })

  // The phone sends its session at every start of the watchapp.
  it('should change nothing when the session held arrives again, before or after a restart', () => {
    fc.assert(
      fc.property(sessionArbitrary, (session) => {
        expect(
          runScenario([
            `arrive ${wireText(session)}`,
            `arrive ${wireText(session)}`,
            'session',
            'restart',
            `arrive ${wireText(session)}`,
            'session',
          ])
        ).toEqual([
          'taken',
          'already-held',
          held(session),
          held(session),
          'already-held',
          held(session),
        ])
      }),
      { numRuns: numRunsFor({ base: 25 }) }
    )
  })

  it('should know the session held by its id alone', () => {
    // Arrange: the same id over other names and loads.
    const sameId: Session.Type = { ...SESSION, lifters: [{ name: 'Zoë' }, { name: 'Ada' }] }

    // Act
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      `arrive ${wireText(sameId)}`,
      'session',
    ])

    // Assert
    expect(results).toEqual(['taken', 'already-held', held(SESSION)])
  })

  it('should replace the session held with another, and keep that one across a restart', () => {
    fc.assert(
      fc.property(sessionArbitrary, sessionArbitrary, (first, second) => {
        fc.pre(first.id !== second.id)
        expect(
          runScenario([
            `arrive ${wireText(first)}`,
            `arrive ${wireText(second)}`,
            'session',
            'restart',
          ])
        ).toEqual(['taken', 'taken', held(second), held(second)])
      }),
      { numRuns: numRunsFor({ base: 25 }) }
    )
  })
})

describe('the workouts', () => {
  it('should persist both workouts and then the progress at start, and nothing before', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      'changed',
      'workouts',
      `start ${STARTED_AT}`,
      'changed',
      'turn',
    ])

    expect(results).toEqual([
      'taken',
      SESSION_KEYS,
      expect.stringMatching(/^not-started 0 /),
      'started',
      `${PERSIST_KEY_WORKOUT_OF_FIRST_LIFTER} ${PERSIST_KEY_WORKOUT_OF_SECOND_LIFTER} ${PERSIST_KEY_WORKOUTS_PROGRESS} ${PERSIST_KEY_LAST_WEARER_NAME}`,
      '0 0 0',
    ])
  })

  it("should persist each entry as it is made, the one lifter's workout it changes", () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(0),
      'changed',
      `enter 5 ${STARTED_AT + 60}`,
      'changed',
      `enter 4 ${STARTED_AT + 120}`,
      'changed',
      `sit-out 0 ${STARTED_AT + 180}`,
      'changed',
      `take-back ${STARTED_AT + 200}`,
      'changed',
      `take-back ${STARTED_AT + 210}`,
      'changed',
      `enter 100 ${STARTED_AT + 240}`,
      'changed',
    ])

    // An entry that leaves a rest vibration ahead also writes its wakeup's
    // id, after deleting the one before.
    const firstLifter = PERSIST_KEY_WORKOUT_OF_FIRST_LIFTER
    const secondLifter = PERSIST_KEY_WORKOUT_OF_SECOND_LIFTER
    const wakeup = PERSIST_KEY_REST_WAKEUP
    expect(results.slice(3)).toEqual([
      'entered',
      String(firstLifter),
      'entered',
      `${secondLifter} ${wakeup}`,
      'sat-out',
      `${firstLifter} -${wakeup} ${wakeup}`,
      'taken-back',
      `${firstLifter} -${wakeup} ${wakeup}`,
      'taken-back',
      `${secondLifter} -${wakeup}`,
      'refused',
      '',
    ])
  })

  it('should persist an exercise chosen in the progress, and keep it under way across a restart', () => {
    const results = runScenario([
      `arrive ${wireText(TWO_EXERCISE_SESSION)}`,
      ...startAndEnter(1),
      'changed',
      `choose 1 ${STARTED_AT + 90}`,
      'changed',
      'turn',
      'restart',
      'turn',
      `enter 5 ${STARTED_AT + 120}`,
      'restart',
      'turn',
    ])

    expect(results.slice(4)).toEqual([
      'chosen',
      // The turn is the first lifter's again, whose rest now has a wakeup.
      `${PERSIST_KEY_WORKOUTS_PROGRESS} ${PERSIST_KEY_REST_WAKEUP}`,
      '1 0 0',
      held(TWO_EXERCISE_SESSION),
      '1 0 0',
      'entered',
      held(TWO_EXERCISE_SESSION),
      '1 1 0',
    ])
  })

  it("should persist changed reps and a set taken back, the one lifter's workout, and the progress only with the choice changed", () => {
    const results = runScenario([
      `arrive ${wireText(TWO_EXERCISE_SESSION)}`,
      `start ${STARTED_AT}`,
      // Both lifters' one Squat set, then the first lifter's Bench Press.
      ...[60, 120, 1200].map((seconds) => `enter 5 ${STARTED_AT + seconds}`),
      'changed',
      `change-reps 0 0 0 60 3 ${STARTED_AT + 1210}`,
      'changed',
      // The turn stays at Bench Press, though Squat has a set left again.
      `take-back-set 0 0 0 60 ${STARTED_AT + 1220}`,
      'changed',
      'turn',
      'workouts',
      'restart',
      'turn',
      'workouts',
    ])

    const firstLifter = PERSIST_KEY_WORKOUT_OF_FIRST_LIFTER
    const workouts = results[11]
    expect(results.slice(6)).toEqual([
      'changed',
      String(firstLifter),
      'taken-back',
      `${firstLifter} ${PERSIST_KEY_WORKOUTS_PROGRESS}`,
      '1 1 0',
      workouts,
      held(TWO_EXERCISE_SESSION),
      '1 1 0',
      workouts,
    ])
  })

  it('should persist the exercise a take-back puts under way in place of the one chosen before', () => {
    const results = runScenario([
      `arrive ${wireText(TWO_EXERCISE_SESSION)}`,
      ...startAndEnter(1),
      `choose 1 ${STARTED_AT + 90}`,
      'turn',
      `take-back ${STARTED_AT + 120}`,
      'turn',
      'restart',
      'turn',
    ])

    expect(results.slice(3)).toEqual([
      'chosen',
      '1 0 0',
      'taken-back',
      '0 0 0',
      held(TWO_EXERCISE_SESSION),
      '0 0 0',
    ])
  })

  it('should refuse to choose, change reps or take back before start, once timed out and after finish, persisting nothing', () => {
    const changesAt = (now: number): ReadonlyArray<string> => [
      'changed',
      `choose 1 ${now}`,
      `change-reps 0 0 0 60 3 ${now}`,
      `take-back-set 0 0 0 60 ${now}`,
      `take-back ${now}`,
      'changed',
    ]

    const results = runScenario([
      `arrive ${wireText(TWO_EXERCISE_SESSION)}`,
      ...changesAt(STARTED_AT),
      ...startAndEnter(1),
      ...changesAt(STARTED_AT + TWELVE_HOURS_IN_SECONDS + 1),
      'finish',
      ...changesAt(STARTED_AT + 120),
    ])

    const allRefused = [...Array.from({ length: 4 }, () => 'refused'), '']
    expect([results.slice(2, 7), results.slice(10, 15), results.slice(17)]).toEqual([
      allRefused,
      allRefused,
      allRefused,
    ])
  })

  it("should persist a set's start and its end in the progress, the entry before the end, and nothing for a start refused", () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(0),
      'changed',
      `start-set ${STARTED_AT + 20}`,
      'changed',
      `start-set ${STARTED_AT + 25}`,
      'changed',
      `cancel-set-start ${STARTED_AT + 30}`,
      'changed',
      `confirm-cancel ${STARTED_AT + 33}`,
      'changed',
      `confirm-cancel ${STARTED_AT + 36}`,
      'changed',
      `start-set ${STARTED_AT + 40}`,
      'changed',
      `enter 5 ${STARTED_AT + 60}`,
      'changed',
      `start-set ${STARTED_AT + 70}`,
      'changed',
      `sit-out 1 ${STARTED_AT + 80}`,
      'changed',
    ])

    const progress = String(PERSIST_KEY_WORKOUTS_PROGRESS)
    expect(results.slice(3)).toEqual([
      'set-started',
      progress,
      'refused',
      '',
      'cancelled',
      '',
      'confirmed',
      progress,
      'confirmed',
      '',
      'set-started',
      progress,
      'entered',
      `${PERSIST_KEY_WORKOUT_OF_FIRST_LIFTER} ${progress}`,
      'set-started',
      progress,
      'sat-out',
      `${PERSIST_KEY_WORKOUT_OF_SECOND_LIFTER} ${progress} ${PERSIST_KEY_REST_WAKEUP}`,
    ])
  })

  it('should keep a set started out of turn that lifter’s across a restart, the watch’s wearer and heart rate as they are', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(0),
      `start-set-of 1 ${STARTED_AT + 20}`,
      'restart',
      'started-set',
      'turn',
      'rest-vibration',
      `heart-rate 120 ${STARTED_AT + 30}`,
      `enter 5 ${STARTED_AT + 80}`,
      'workouts',
      'turn',
      'heart-rate-of 1',
    ])

    expect(results.slice(4, 7)).toEqual([`0 1 0 ${STARTED_AT + 20}`, '0 1 0', 'none'])
    // The second lifter's one set, the watch on the other: at 80, 5 reps, took 60.
    expect(results[9]).toMatch(/ \| 3 1 0 0 0 0 1 80 0 5 60 0 [0 ]*$/)
    expect(results.slice(10)).toEqual(['0 0 0', 'none'])
  })

  it('should persist a warm-up’s start in the progress, and its entry in its lifter’s workout before the progress', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(0),
      'changed',
      `start-warm-up-of 1 ${STARTED_AT + 20}`,
      'changed',
      'restart',
      'started-set',
      `enter-warm-up ${STARTED_AT + 80}`,
      'changed',
      'started-set',
    ])

    expect(results.slice(-7)).toEqual([
      'warm-up-started',
      String(PERSIST_KEY_WORKOUTS_PROGRESS),
      expect.stringMatching(/^held /),
      `0 1 0 ${STARTED_AT + 20} warm-up`,
      'entered',
      `${PERSIST_KEY_WORKOUT_OF_SECOND_LIFTER} ${PERSIST_KEY_WORKOUTS_PROGRESS}`,
      'none',
    ])
  })

  it.each([
    ['a set', `start-set ${STARTED_AT + 70}`],
    ['a warm-up', `start-warm-up-of 1 ${STARTED_AT + 70}`],
  ])(
    'should drop the workouts with %s under way when cancelled, keeping the session and nothing else, after a restart too',
    (_, underWay) => {
      const results = runScenario([
        `arrive ${wireText(SESSION)}`,
        ...startAndEnter(1),
        `heart-rate 120 ${STARTED_AT + 65}`,
        'persist-heart-rate',
        'changed',
        underWay,
        'changed',
        'cancel-workouts',
        'changed',
        'started-set',
        'workouts',
        'rest-vibration',
        'restart',
        'workouts',
        `keys`,
      ])

      expect(results.slice(-10)).toEqual([
        expect.stringMatching(/started$/),
        String(PERSIST_KEY_WORKOUTS_PROGRESS),
        'cancelled',
        `-${PERSIST_KEY_WORKOUTS_PROGRESS} -${PERSIST_KEY_WORKOUT_OF_FIRST_LIFTER} -${PERSIST_KEY_WORKOUT_OF_SECOND_LIFTER} -${PERSIST_KEY_HEART_RATE}`,
        'none',
        expect.stringMatching(/^not-started 0 /),
        'none',
        `held ${wireText(SESSION)}`,
        expect.stringMatching(/^not-started 0 /),
        expect.not.stringMatching(
          new RegExp(
            `\\b(${PERSIST_KEY_WORKOUTS_PROGRESS}|${PERSIST_KEY_WORKOUT_OF_FIRST_LIFTER}|${PERSIST_KEY_HEART_RATE})\\b`
          )
        ),
      ])
    }
  )

  it('should keep a set under way across a restart, its time running on', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(0),
      `start-set ${STARTED_AT + 20}`,
      'restart',
      'started-set',
      `enter 5 ${STARTED_AT + 80}`,
      'workouts',
    ])

    expect(results[4]).toBe(`0 0 0 ${STARTED_AT + 20}`)
    // One set, the watch on its lifter: entered at 80, 5 reps, took 60.
    expect(results[6]).toMatch(/ \| 3 1 0 0 0 1 0 80 0 5 60 0 /)
  })

  it.each([
    ['finished', 'finish'],
    ['timed out', `finish-timed-out ${STARTED_AT + TWELVE_HOURS_IN_SECONDS + 1}`],
  ])(
    'should still have the sets entered after a restart, %s with another set under way',
    (_, step) => {
      const results = runScenario([
        `arrive ${wireText(SESSION)}`,
        ...startAndEnter(1),
        `start-set ${STARTED_AT + 90}`,
        step,
        'workouts',
        'restart',
        'workouts',
        'started-set',
      ])

      const workouts = results[5]
      expect(workouts).toMatch(new RegExp(`^finished ${STARTED_AT} \\| 3 1 0 `))
      expect(results.slice(6)).toEqual([held(SESSION), workouts, 'none'])
    }
  )

  // Holding Back leaves the app, and its press is taken as a cancel first.
  it('should have a set under way again after a restart when its cancel was not confirmed, and not once it was', () => {
    const cancelled = [
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(0),
      `start-set ${STARTED_AT + 20}`,
      `cancel-set-start ${STARTED_AT + 30}`,
      'started-set',
    ]

    const unconfirmed = runScenario([...cancelled, 'restart', 'started-set'])
    const confirmed = runScenario([
      ...cancelled,
      `confirm-cancel ${STARTED_AT + 33}`,
      'restart',
      'started-set',
    ])

    expect([unconfirmed[4], unconfirmed.at(-1), confirmed.at(-1)]).toEqual([
      'none',
      `0 0 0 ${STARTED_AT + 20}`,
      'none',
    ])
  })

  // The entry is written before the end of the start: a restart between the
  // two finds the start still there.
  it('should have no set under way when the entry that ended it was persisted and the end was not', () => {
    const underWay = [
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(0),
      `start-set ${STARTED_AT + 20}`,
    ]
    const [progressUnderWay = ''] = runScenario([
      ...underWay,
      `persisted ${PERSIST_KEY_WORKOUTS_PROGRESS}`,
    ]).slice(-1)

    const results = runScenario([
      ...underWay,
      `enter 5 ${STARTED_AT + 60}`,
      `persist-bytes ${PERSIST_KEY_WORKOUTS_PROGRESS} ${progressUnderWay}`,
      'workouts',
      'restart',
      'started-set',
      'turn',
      'workouts',
      `start-set ${STARTED_AT + 90}`,
    ])

    const workouts = results[5]
    expect(results.slice(7)).toEqual(['none', '0 1 0', workouts, 'set-started'])
  })

  it('should show the same turn and workouts after a restart, and when the session arrives again', () => {
    fc.assert(
      fc.property(sessionPartEnteredArbitrary, ({ session, enteredSets }) => {
        const results = runScenario([
          `arrive ${wireText(session)}`,
          ...startAndEnter(enteredSets),
          'workouts',
          'turn',
          'restart',
          'workouts',
          'turn',
          `arrive ${wireText(session)}`,
          'workouts',
          'turn',
        ])

        const [workouts = '', turn] = results.slice(2 + enteredSets)
        expect(workouts).toMatch(new RegExp(`^underway ${STARTED_AT} `))
        expect(results.slice(2 + enteredSets)).toEqual([
          workouts,
          turn,
          held(session),
          workouts,
          turn,
          'already-held',
          workouts,
          turn,
        ])
      }),
      { numRuns: numRunsFor({ base: 25 }) }
    )
  })

  it('should keep the session and the workouts under way when another session arrives, and ask, across a restart too', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(3),
      'workouts',
      'changed',
      `arrive ${wireText(OTHER_SESSION)}`,
      'changed',
      'session',
      'workouts',
      'waiting',
      'restart',
      'workouts',
      'waiting',
      `arrive ${wireText(OTHER_SESSION)}`,
    ])

    const workouts = results[5]
    expect(results.slice(7)).toEqual([
      'asks',
      '',
      held(SESSION),
      workouts,
      waiting(OTHER_SESSION),
      held(SESSION),
      workouts,
      'none',
      'asks',
    ])
  })

  it('should discard the workouts under way when the lifter takes the waiting session', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(3),
      `arrive ${wireText(OTHER_SESSION)}`,
      'changed',
      'take-waiting',
      'changed',
      'workouts',
      'turn',
      'waiting',
      'keys',
      'restart',
      'workouts',
    ])

    expect(results.slice(7)).toEqual([
      'taken',
      `-${PERSIST_KEY_REST_WAKEUP} -${PERSIST_KEY_WORKOUTS_PROGRESS} -${PERSIST_KEY_WORKOUT_OF_FIRST_LIFTER} -${PERSIST_KEY_WORKOUT_OF_SECOND_LIFTER} ${SESSION_KEYS}`,
      expect.stringMatching(/^not-started 0 /),
      'none',
      'none',
      `${SESSION_KEYS} ${PERSIST_KEY_LAST_WEARER_NAME}`,
      held(OTHER_SESSION),
      expect.stringMatching(/^not-started 0 /),
    ])
  })

  it('should have a waiting session unanswered until the lifter refuses it, and any other after it', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      'unanswered',
      ...startAndEnter(1),
      `arrive ${wireText(OTHER_SESSION)}`,
      'unanswered',
      'refuse',
      'unanswered',
      `arrive ${wireText(OTHER_SESSION)}`,
      'unanswered',
      `arrive ${wireText(THIRD_SESSION)}`,
      'unanswered',
      `arrive ${wireText(SESSION)}`,
      'unanswered',
      `arrive ${wireText(THIRD_SESSION)}`,
      'finish',
      'unanswered',
    ])

    expect(results.filter((result) => /^(yes|no)$/.test(result))).toEqual([
      'no',
      'yes',
      'no',
      'no',
      'yes',
      'no',
      'no',
    ])
  })

  it('should not ask again about a session the lifter refused, across a restart too, and ask about any other', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(3),
      'workouts',
      `arrive ${wireText(OTHER_SESSION)}`,
      'changed',
      'refuse',
      'changed',
      `arrive ${wireText(OTHER_SESSION)}`,
      'restart',
      `arrive ${wireText(OTHER_SESSION)}`,
      'waiting',
      'workouts',
      `arrive ${wireText(THIRD_SESSION)}`,
      'waiting',
    ])

    const workouts = results[5]
    expect(results.slice(6)).toEqual([
      'asks',
      expect.any(String),
      'refused',
      String(PERSIST_KEY_REFUSED_SESSION_ID),
      'waits',
      held(SESSION),
      'waits',
      waiting(OTHER_SESSION),
      workouts,
      'asks',
      waiting(THIRD_SESSION),
    ])
  })

  it('should forget the refused session once the workouts it was refused for are discarded', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(3),
      `arrive ${wireText(OTHER_SESSION)}`,
      'refuse',
      `arrive ${wireText(THIRD_SESSION)}`,
      'take-waiting',
      'keys',
      ...startAndEnter(1),
      `arrive ${wireText(OTHER_SESSION)}`,
    ])

    expect(results.slice(6)).toEqual([
      'refused',
      'asks',
      'taken',
      `${SESSION_KEYS} ${PERSIST_KEY_LAST_WEARER_NAME}`,
      'started',
      'entered',
      'asks',
    ])
  })

  it('should have no session waiting once the phone sends the session held again', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(3),
      `arrive ${wireText(OTHER_SESSION)}`,
      `arrive ${wireText(SESSION)}`,
      'waiting',
      'take-waiting',
      'session',
    ])

    expect(results.slice(5)).toEqual(['asks', 'already-held', 'none', 'taken', held(SESSION)])
  })

  // The watch holds the only copy of finished workouts.
  it('should keep finished workouts the phone has not confirmed when the session the lifter refused arrives at the next start', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(3),
      `arrive ${wireText(OTHER_SESSION)}`,
      'refuse',
      `enter 5 ${STARTED_AT + 600}`,
      'finish',
      'workouts',
      'restart',
      'changed',
      `arrive ${wireText(OTHER_SESSION)}`,
      'changed',
      'session',
      'workouts',
      'waiting',
    ])

    const finished = results[9]
    expect(finished).toMatch(new RegExp(`^finished ${STARTED_AT} `))
    expect(results.slice(10)).toEqual([
      held(SESSION),
      expect.any(String),
      'left',
      '',
      held(SESSION),
      finished,
      'none',
    ])
  })

  it('should keep workouts that timed out when another session arrives at the same start', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(3),
      'restart',
      `finish-timed-out ${STARTED_AT + TWELVE_HOURS_IN_SECONDS + 1}`,
      'workouts',
      'changed',
      `arrive ${wireText(OTHER_SESSION)}`,
      'changed',
      'session',
      'workouts',
      'restart',
      'workouts',
    ])

    const finished = results[7]
    expect(finished).toMatch(new RegExp(`^finished ${STARTED_AT} `))
    expect(results.slice(5)).toEqual([
      held(SESSION),
      'timed-out',
      finished,
      expect.any(String),
      'left',
      '',
      held(SESSION),
      finished,
      held(SESSION),
      finished,
    ])
  })

  it('should keep finished workouts the phone has not confirmed across a restart and another session, until the lifter discards them', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(3),
      'workouts',
      'finish',
      'changed',
      'workouts',
      'restart',
      'workouts',
      `arrive ${wireText(SESSION)}`,
      `enter 0 ${STARTED_AT + 600}`,
      `arrive ${wireText(OTHER_SESSION)}`,
      'session',
      'workouts',
      'take-waiting',
      'session',
      'workouts',
      'discard',
      'session',
      'workouts',
      'keys',
    ])

    const finished = (results[5] ?? '').replace('underway', 'finished')
    expect(results.slice(6)).toEqual([
      'finished',
      expect.stringMatching(
        new RegExp(`${PERSIST_KEY_WORKOUTS_PROGRESS} -${PERSIST_KEY_REST_WAKEUP}$`)
      ),
      finished,
      held(SESSION),
      finished,
      'already-held',
      'refused',
      'left',
      held(SESSION),
      finished,
      'taken',
      held(SESSION),
      finished,
      'discarded',
      'none',
      expect.stringMatching(/^not-started 0/),
      String(PERSIST_KEY_LAST_WEARER_NAME),
    ])
  })

  it('should take the waiting session on finishing with no set entered: there are no workouts to keep', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(0),
      `arrive ${wireText(OTHER_SESSION)}`,
      'refuse',
      'finish',
      'session',
      'workouts',
      'keys',
    ])

    expect(results.slice(2)).toEqual([
      'asks',
      'refused',
      'finished',
      held(OTHER_SESSION),
      expect.stringMatching(/^not-started 0 /),
      `${SESSION_KEYS} ${PERSIST_KEY_LAST_WEARER_NAME}`,
    ])
  })

  it('should go back to not started, persisting no workouts, on finishing with no set entered', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(0),
      `sit-out 1 ${STARTED_AT + 60}`,
      'finish',
      'workouts',
      'keys',
      'restart',
      'workouts',
      `start ${STARTED_AT + 600}`,
      'turn',
    ])

    expect(results.slice(3)).toEqual([
      'finished',
      expect.stringMatching(/^not-started 0 /),
      `${SESSION_KEYS} ${PERSIST_KEY_LAST_WEARER_NAME}`,
      held(SESSION),
      expect.stringMatching(/^not-started 0 /),
      'started',
      '0 0 0',
    ])
  })

  it('should finish workouts still under way more than 12 hours after start, and keep them finished', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(2),
      `finish-timed-out ${STARTED_AT + TWELVE_HOURS_IN_SECONDS}`,
      'restart',
      `finish-timed-out ${STARTED_AT + TWELVE_HOURS_IN_SECONDS + 1}`,
      'workouts',
      'restart',
      'workouts',
      `finish-timed-out ${STARTED_AT + TWELVE_HOURS_IN_SECONDS + 2}`,
    ])

    expect(results.slice(4)).toEqual([
      'in-time',
      held(SESSION),
      'timed-out',
      expect.stringMatching(new RegExp(`^finished ${STARTED_AT} `)),
      held(SESSION),
      results[7],
      'in-time',
    ])
  })

  it.each([
    ['the progress', PERSIST_KEY_WORKOUTS_PROGRESS, 26],
    ["the first lifter's workout", PERSIST_KEY_WORKOUT_OF_FIRST_LIFTER, 229],
    ["the second lifter's workout", PERSIST_KEY_WORKOUT_OF_SECOND_LIFTER, 229],
  ])('should hold workouts not started when %s persisted is not one', (_, key, size) => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(3),
      `persist ${key} ${size}`,
      'restart',
      'workouts',
      'turn',
    ])

    expect(results.slice(5)).toEqual([
      'persisted',
      held(SESSION),
      expect.stringMatching(/^not-started 0 /),
      'none',
    ])
  })
})

describe('the heart rate', () => {
  /** Two sets a minute apart under way, the watch on Salk, with nothing yet read. */
  const UNDERWAY = [`arrive ${wireText(SESSION)}`, ...startAndEnter(2), 'changed']
  const heartRates = (count: number, first = 0): ReadonlyArray<string> =>
    Array.from(
      { length: count },
      (_, index) => `heart-rate ${100 + ((first + index) % 50)} ${STARTED_AT + 5 * (first + index)}`
    )
  const beats = (count: number): string =>
    Array.from({ length: count }, (_, index) => 100 + (index % 50)).join(' ')

  it('should persist once a minute, and when asked, only the part that has new readings', () => {
    expect(
      runScenario([
        ...UNDERWAY,
        ...heartRates(11),
        'changed',
        ...heartRates(1, 11),
        'changed',
        'persist-heart-rate',
        'changed',
        ...heartRates(1, 12),
        'persist-heart-rate',
        'changed',
      ]).filter((_, step) => [16, 18, 20, 23].includes(step))
    ).toEqual(['', String(PERSIST_KEY_HEART_RATE), '', String(PERSIST_KEY_HEART_RATE)])
  })

  it('should come back whole after a restart, across the parts it is persisted in', () => {
    // Past two parts of 192 samples.
    const results = runScenario([
      ...UNDERWAY,
      ...heartRates(400),
      'persist-heart-rate',
      'restart',
      'heart-rate-of 0',
      'heart-rate-of 1',
    ])

    expect(results.slice(-2)).toEqual([beats(400), 'none'])
  })

  it('should be the wearer’s, and change hands with the watch', () => {
    expect(
      runScenario([
        ...UNDERWAY,
        `heart-rate 100 ${STARTED_AT + 125}`,
        `change-wearer 1 ${STARTED_AT + 128}`,
        `heart-rate 140 ${STARTED_AT + 130}`,
        'persist-heart-rate',
        'restart',
        'heart-rate-of 0',
        'heart-rate-of 1',
      ])
        .slice(-2)
        .map((samples) => samples.split(' ').filter((sample) => sample !== '0'))
    ).toEqual([['100'], ['140']])
  })

  it('should keep nothing before the start and after finish, and go with the workouts', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      `heart-rate 90 ${STARTED_AT}`,
      ...startAndEnter(1),
      `heart-rate 100 ${STARTED_AT + 1}`,
      'finish',
      `heart-rate 110 ${STARTED_AT + 10}`,
      'heart-rate-of 0',
      'discard',
      'heart-rate-of 0',
      `persisted ${PERSIST_KEY_HEART_RATE}`,
    ])

    expect(results.slice(-4)).toEqual(['100', 'discarded', 'none', 'nothing'])
  })

  it('should cost only its own readings, never the workouts, when a part is not one of theirs', () => {
    const results = runScenario([
      ...UNDERWAY,
      ...heartRates(12),
      'workouts',
      `persist ${PERSIST_KEY_HEART_RATE} 221`,
      'restart',
      'workouts',
      'heart-rate-of 0',
    ])

    expect(results.at(-2)).toBe(results.at(-5))
    expect(results.at(-1)).toBe('none')
  })
})

describe('state_wearer_to_offer', () => {
  const asSession = (id: string, names: ReadonlyArray<string>): Session.Type => ({
    ...SESSION,
    id,
    lifters: names.map((name) => ({ name })),
  })

  it('should be nobody until somebody has said, then the one last said, by name, whatever the session', () => {
    const swapped = asSession('00000000000000aa', ['Curie', 'Salk'])
    const strangers = asSession('00000000000000bb', ['Zoë', 'Ada'])

    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      'wearer-to-offer',
      `start ${STARTED_AT}`,
      'wearer-to-offer',
      `change-wearer 1 ${STARTED_AT + 60}`,
      'wearer-to-offer',
      'finish',
      'restart',
      'wearer-to-offer',
      `arrive ${wireText(swapped)}`,
      'wearer-to-offer',
      `arrive ${wireText(strangers)}`,
      'wearer-to-offer',
      `arrive ${wireText(SESSION)}`,
      'wearer-to-offer',
    ])

    expect(results.filter((result) => /^(\d|nobody)$/.test(result))).toEqual([
      'nobody',
      '0',
      '1',
      '1',
      '0',
      'nobody',
      '1',
    ])
  })
})

// rest-vibration.c, which state.c calls after every change to the workouts.
// SESSION's sets reach their reps at 5, so a rest is 3 minutes after one.
describe('the rest vibration', () => {
  const THREE_MINUTES_IN_SECONDS = 180
  const FIRST_SET_AT = STARTED_AT + 60
  const SECOND_SET_AT = STARTED_AT + 150
  /** When the first lifter has rested enough after a set at `FIRST_SET_AT`. */
  const FIRST_LIFTER_RESTED_AT = FIRST_SET_AT + THREE_MINUTES_IN_SECONDS

  /** Both lifters' first sets entered, the turn the first lifter's again with their rest still running. */
  const untilSecondTurnOfFirstLifter: ReadonlyArray<string> = [
    `arrive ${wireText(SESSION)}`,
    `start ${STARTED_AT}`,
    `enter 5 ${FIRST_SET_AT}`,
    `enter 5 ${SECOND_SET_AT}`,
  ]

  const timerAndWakeup = (now: number, at: number): string =>
    `timer ${(at - now) * 1000} wakeup ${at}`

  it('should schedule a timer and a wakeup for the moment the lifter whose turn it is has rested enough', () => {
    const results = runScenario([
      ...untilSecondTurnOfFirstLifter,
      'rest-vibration',
      `persisted ${PERSIST_KEY_REST_WAKEUP}`,
    ])

    expect(results.slice(4)).toEqual([
      timerAndWakeup(SECOND_SET_AT, FIRST_LIFTER_RESTED_AT),
      expect.stringMatching(/^\d+ \d+ \d+ \d+$/),
    ])
  })

  it.each([
    ['30 seconds ahead', 30, true],
    ['29 seconds ahead', 29, false],
    ['a second ahead', 1, false],
  ])(
    'should schedule a wakeup only 30 seconds ahead or more: a vibration %s',
    (_, secondsAhead, hasWakeup) => {
      const now = FIRST_LIFTER_RESTED_AT - secondsAhead

      const results = runScenario([
        `arrive ${wireText(SESSION)}`,
        `start ${STARTED_AT}`,
        `enter 5 ${FIRST_SET_AT}`,
        `enter 5 ${now}`,
        'rest-vibration',
        `persisted ${PERSIST_KEY_REST_WAKEUP}`,
      ])

      expect(results.slice(4)).toEqual(
        hasWakeup
          ? [timerAndWakeup(now, FIRST_LIFTER_RESTED_AT), expect.stringMatching(/^\d/)]
          : [`timer ${secondsAhead * 1000}`, 'nothing']
      )
    }
  )

  it("should schedule nothing before a lifter's first set, or for a turn that arrives with the rest over", () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      'rest-vibration',
      `start ${STARTED_AT}`,
      'rest-vibration',
      `enter 5 ${FIRST_SET_AT}`,
      'rest-vibration',
      `enter 5 ${FIRST_LIFTER_RESTED_AT}`,
      'rest-vibration',
      'keys',
    ])

    expect(results).toEqual([
      'taken',
      'none',
      'started',
      'none',
      'entered',
      'none',
      'entered',
      'none',
      expect.not.stringContaining(String(PERSIST_KEY_REST_WAKEUP)),
    ])
  })

  it('should cancel the vibration scheduled and schedule the one now due after a sit-out and after each entry taken back', () => {
    const results = runScenario([
      ...untilSecondTurnOfFirstLifter,
      `sit-out 0 ${SECOND_SET_AT + 10}`,
      'turn',
      'rest-vibration',
      `take-back ${SECOND_SET_AT + 20}`,
      'turn',
      'rest-vibration',
      `take-back ${SECOND_SET_AT + 25}`,
      'turn',
      'rest-vibration',
    ])

    expect(results.slice(4)).toEqual([
      'sat-out',
      '0 1 1',
      timerAndWakeup(SECOND_SET_AT + 10, SECOND_SET_AT + THREE_MINUTES_IN_SECONDS),
      'taken-back',
      '0 0 1',
      timerAndWakeup(SECOND_SET_AT + 20, FIRST_LIFTER_RESTED_AT),
      'taken-back',
      '0 1 0',
      'none',
    ])
  })

  it('should schedule the vibration now due after an exercise is chosen, reps are changed and an earlier set is taken back', () => {
    const now = SECOND_SET_AT + 10
    const twoMinutesInSeconds = 120

    const results = runScenario([
      `arrive ${wireText(TWO_EXERCISE_SESSION)}`,
      `start ${STARTED_AT}`,
      `enter 5 ${FIRST_SET_AT}`,
      'rest-vibration',
      // From Curie, with no set yet, to Salk, resting since his.
      `choose 1 ${FIRST_SET_AT + 10}`,
      'rest-vibration',
      `enter 5 ${SECOND_SET_AT}`,
      `choose 0 ${now}`,
      `enter 5 ${now}`,
      // Curie's turn at Bench Press.
      'turn',
      'rest-vibration',
      // That set fell short: two minutes more.
      `change-reps 0 1 0 160 4 ${now + 5}`,
      'rest-vibration',
      // Without it there is none to rest from.
      `take-back-set 0 1 0 160 ${now + 10}`,
      'turn',
      'rest-vibration',
    ])

    const restedAt = now + THREE_MINUTES_IN_SECONDS
    expect(results.slice(3)).toEqual([
      'none',
      'chosen',
      timerAndWakeup(FIRST_SET_AT + 10, FIRST_LIFTER_RESTED_AT),
      'entered',
      'chosen',
      'entered',
      '1 1 0',
      timerAndWakeup(now, restedAt),
      'changed',
      timerAndWakeup(now + 5, restedAt + twoMinutesInSeconds),
      'taken-back',
      '0 1 0',
      'none',
    ])
  })

  it.each([
    ['Finish is pressed', ['finish']],
    ['the workouts time out', [`finish-timed-out ${STARTED_AT + TWELVE_HOURS_IN_SECONDS + 1}`]],
    [
      'the workouts are discarded for another session',
      [`arrive ${wireText(OTHER_SESSION)}`, 'take-waiting'],
    ],
  ])('should leave no vibration scheduled once %s', (_, steps) => {
    const results = runScenario([
      ...untilSecondTurnOfFirstLifter,
      'rest-vibration',
      ...steps,
      'rest-vibration',
      `persisted ${PERSIST_KEY_REST_WAKEUP}`,
    ])

    expect([results[4], ...results.slice(-2)]).toEqual([
      timerAndWakeup(SECOND_SET_AT, FIRST_LIFTER_RESTED_AT),
      'none',
      'nothing',
    ])
  })

  it('should leave no vibration scheduled while a set is under way, stay quiet if started by a wakeup then, and schedule it again once cancelled', () => {
    const results = runScenario([
      ...untilSecondTurnOfFirstLifter,
      `start-set ${SECOND_SET_AT + 10}`,
      'rest-vibration',
      `persisted ${PERSIST_KEY_REST_WAKEUP}`,
      'restart',
      `launch wakeup ${FIRST_LIFTER_RESTED_AT}`,
      'rest-vibration',
      `cancel-set-start ${SECOND_SET_AT + 20}`,
      'rest-vibration',
      `confirm-cancel ${SECOND_SET_AT + 23}`,
      'rest-vibration',
    ])

    expect(results.slice(4)).toEqual([
      'set-started',
      'none',
      'nothing',
      held(SESSION),
      'quiet',
      'none',
      'cancelled',
      `timer ${(FIRST_LIFTER_RESTED_AT - SECOND_SET_AT - 20) * 1000}`,
      'confirmed',
      timerAndWakeup(SECOND_SET_AT + 23, FIRST_LIFTER_RESTED_AT),
    ])
  })

  it('should vibrate for a rest that is over before the cancel of a start is confirmed', () => {
    const results = runScenario([
      ...untilSecondTurnOfFirstLifter,
      `start-set ${FIRST_LIFTER_RESTED_AT - 10}`,
      `cancel-set-start ${FIRST_LIFTER_RESTED_AT - 2}`,
      'rest-vibration',
      'fire-timer',
      `confirm-cancel ${FIRST_LIFTER_RESTED_AT + 1}`,
      'rest-vibration',
    ])

    expect(results.slice(6)).toEqual(['timer 2000', 'vibrated', 'confirmed', 'none'])
  })

  it('should vibrate once when the timer fires while the app is open', () => {
    const results = runScenario([...untilSecondTurnOfFirstLifter, 'fire-timer', 'rest-vibration'])

    // The wakeup, due the same second, finds the app open and starts nothing.
    expect(results.slice(4)).toEqual(['vibrated', `wakeup ${FIRST_LIFTER_RESTED_AT}`])
  })

  it('should keep the wakeup when the app is left, and set the timer again when the lifter opens it before the rest is over', () => {
    const openedAt = SECOND_SET_AT + 40

    const results = runScenario([
      ...untilSecondTurnOfFirstLifter,
      'restart',
      'rest-vibration',
      `launch user ${openedAt}`,
      'rest-vibration',
    ])

    expect(results.slice(5)).toEqual([
      `wakeup ${FIRST_LIFTER_RESTED_AT}`,
      'quiet',
      timerAndWakeup(openedAt, FIRST_LIFTER_RESTED_AT),
    ])
  })

  it('should vibrate when the wakeup starts the app, on the same turn, with nothing more scheduled', () => {
    const results = runScenario([
      ...untilSecondTurnOfFirstLifter,
      'turn',
      'restart',
      `launch wakeup ${FIRST_LIFTER_RESTED_AT}`,
      'turn',
      'rest-vibration',
      `persisted ${PERSIST_KEY_REST_WAKEUP}`,
    ])

    expect(results.slice(4)).toEqual([
      '0 0 1',
      held(SESSION),
      'vibrated',
      '0 0 1',
      'none',
      'nothing',
    ])
  })

  it('should stay quiet when the lifter opens the app after the rest is over', () => {
    const results = runScenario([
      ...untilSecondTurnOfFirstLifter,
      'restart',
      `launch user ${FIRST_LIFTER_RESTED_AT + 30}`,
      'rest-vibration',
    ])

    expect(results.slice(5)).toEqual(['quiet', 'none'])
  })

  it('should stay quiet when the wakeup starts the app on workouts that have timed out', () => {
    const results = runScenario([
      ...untilSecondTurnOfFirstLifter,
      'restart',
      `finish-timed-out ${STARTED_AT + TWELVE_HOURS_IN_SECONDS + 1}`,
      `launch wakeup ${STARTED_AT + TWELVE_HOURS_IN_SECONDS + 1}`,
      'rest-vibration',
    ])

    expect(results.slice(5)).toEqual(['timed-out', 'quiet', 'none'])
  })

  it('should schedule the timer alone, and persist no wakeup, when Pebble refuses the wakeup', () => {
    const results = runScenario([
      'refuse-wakeups',
      ...untilSecondTurnOfFirstLifter,
      'rest-vibration',
      `persisted ${PERSIST_KEY_REST_WAKEUP}`,
    ])

    expect(results.slice(5)).toEqual([
      `timer ${(FIRST_LIFTER_RESTED_AT - SECOND_SET_AT) * 1000}`,
      'nothing',
    ])
  })

  it('should have scheduled, after any entries, the vibration the workouts give: a timer when it is ahead, and a wakeup too from 30 seconds ahead', () => {
    const entriesArbitrary = fc.array(
      fc.record({
        // A set of no reps falls short; one rep reaches the reps of a set asked for one.
        reps: fc.constantFrom(0, 1),
        secondsLater: fc.integer({ min: 1, max: 400 }),
      }),
      { minLength: 1, maxLength: 30 }
    )
    fc.assert(
      fc.property(sessionArbitrary, entriesArbitrary, (session, entries) => {
        let now = STARTED_AT
        const enterSteps = entries.map(({ reps, secondsLater }) => {
          now += secondsLater
          return `enter ${reps} ${now}`
        })

        const results = runScenario([
          `arrive ${wireText(session)}`,
          `start ${STARTED_AT}`,
          ...enterSteps,
          'vibration-at',
          'rest-vibration',
        ])

        const [vibrationAt, scheduled] = results.slice(-2)
        const secondsAhead = vibrationAt === 'none' ? 0 : Number(vibrationAt) - now
        const timer = `timer ${secondsAhead * 1000}`
        const timerAndMaybeWakeup = secondsAhead >= 30 ? `${timer} wakeup ${vibrationAt}` : timer
        const expected = secondsAhead <= 0 ? 'none' : timerAndMaybeWakeup
        expect(scheduled).toBe(expected)
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })
})

// What the phone confirming a finished workout changes: workouts that are all
// on the phone are no longer the only copy, and the next session replaces
// them without a press.
describe('finished workouts and the phone', () => {
  /** Both lifters with sets entered, finished. */
  const untilFinished: ReadonlyArray<string> = [
    `arrive ${wireText(SESSION)}`,
    ...startAndEnter(3),
    'finish',
  ]

  it("should mark a lifter's finished workout received, in the progress alone, and keep it across a restart", () => {
    const results = runScenario([
      ...untilFinished,
      'changed',
      'received 0',
      'changed',
      'all-received',
      'restart',
      'all-received',
      'received 1',
      'all-received',
      'restart',
      'all-received',
    ])

    expect(results.slice(7)).toEqual([
      'received',
      String(PERSIST_KEY_WORKOUTS_PROGRESS),
      'no',
      held(SESSION),
      'no',
      'received',
      'yes',
      held(SESSION),
      'yes',
    ])
  })

  // An update to this build: the progress as an earlier build persisted it,
  // shorter and under its own version.
  it.each([
    ['mid-workout', [] as ReadonlyArray<string>, 'underway', 'entered'],
    ['after the workouts were finished there', ['finish'], 'finished', 'refused'],
  ])(
    'should show the same workouts after an update from a build that persisted an earlier version of the progress, %s',
    (_, stepsBeforeUpdate, phase, enteringAfter) => {
      const versionsAndSizes =
        runScenario(['earlier-progress-versions'])[0]?.split(' ').map(Number) ?? []
      expect(versionsAndSizes).toHaveLength(6)
      const steps = [`arrive ${wireText(SESSION)}`, ...startAndEnter(3), ...stepsBeforeUpdate]
      const [progress = ''] = runScenario([
        ...steps,
        `persisted ${PERSIST_KEY_WORKOUTS_PROGRESS}`,
      ]).slice(-1)

      for (const index of [0, 2, 4]) {
        const [version, size] = versionsAndSizes.slice(index)
        const earlierProgress = [version, ...progress.split(' ').slice(1, size)].join(' ')
        const results = runScenario([
          ...steps,
          'workouts',
          'turn',
          `persist-bytes ${PERSIST_KEY_WORKOUTS_PROGRESS} ${earlierProgress}`,
          'restart',
          'workouts',
          'turn',
          'all-received',
          `enter 5 ${STARTED_AT + 900}`,
        ])

        const [workouts, turn] = results.slice(steps.length)
        expect(workouts).toMatch(new RegExp(`^${phase} ${STARTED_AT} `))
        expect(earlierProgress).not.toBe(progress)
        expect(results.slice(steps.length)).toEqual([
          workouts,
          turn,
          'persisted',
          held(SESSION),
          workouts,
          turn,
          'no',
          enteringAfter,
        ])
      }
    }
  )

  it('should leave another session, changing nothing, while a finished workout waits for the phone', () => {
    const results = runScenario([
      ...untilFinished,
      'received 0',
      'workouts',
      'changed',
      `arrive ${wireText(OTHER_SESSION)}`,
      'changed',
      'session',
      'workouts',
      'waiting',
    ])

    const finished = results[7]
    expect(finished).toMatch(new RegExp(`^finished ${STARTED_AT} `))
    expect(results.slice(8)).toEqual([
      expect.any(String),
      'left',
      '',
      held(SESSION),
      finished,
      'none',
    ])
  })

  it('should take another session without a press once every finished workout is on the phone', () => {
    const results = runScenario([
      ...untilFinished,
      'received 0',
      'received 1',
      `arrive ${wireText(SESSION)}`,
      'workouts',
      `arrive ${wireText(OTHER_SESSION)}`,
      'session',
      'workouts',
      'restart',
      'workouts',
    ])

    expect(results.slice(8)).toEqual([
      'already-held',
      expect.stringMatching(new RegExp(`^finished ${STARTED_AT} `)),
      'taken',
      held(OTHER_SESSION),
      expect.stringMatching(/^not-started 0 /),
      held(OTHER_SESSION),
      expect.stringMatching(/^not-started 0 /),
    ])
  })

  it('should count only lifters with a set entered: one lifter with a workout, on the phone, is all of them', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(1),
      'finish',
      'received 1',
      'all-received',
      'received 0',
      'all-received',
      `arrive ${wireText(OTHER_SESSION)}`,
    ])

    expect(results.slice(4)).toEqual(['refused', 'no', 'received', 'yes', 'taken'])
  })

  it('should refuse an answer while workouts are under way, and for a lifter the session lacks', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(3),
      'changed',
      'received 0',
      'received 2',
      'changed',
      'all-received',
    ])

    expect(results.slice(6)).toEqual(['refused', 'refused', '', 'no'])
  })

  // The phone may hold the workouts with only its answer lost: the same
  // session started again would be finished under the same workouts' ids.
  it('should hold no session after discarding finished workouts, across a restart, so the session cannot be started again unless the phone sends it', () => {
    const results = runScenario([
      ...untilFinished,
      'received 0',
      'discard',
      'session',
      'keys',
      `start ${STARTED_AT + 5000}`,
      'workouts',
      'restart',
      `arrive ${wireText(SESSION)}`,
      'workouts',
    ])

    expect(results.slice(7)).toEqual([
      'discarded',
      'none',
      String(PERSIST_KEY_LAST_WEARER_NAME),
      'started',
      expect.stringMatching(/^not-started 0/),
      'none',
      'taken',
      expect.stringMatching(/^not-started 0 /),
    ])
  })

  it('should take, on discarding, the session that arrived and was refused while the workouts were under way', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(3),
      `arrive ${wireText(OTHER_SESSION)}`,
      'refuse',
      'finish',
      'take-waiting',
      'session',
      'discard',
      'session',
      'workouts',
    ])

    expect(results.slice(5)).toEqual([
      'asks',
      'refused',
      'finished',
      'taken',
      held(SESSION),
      'discarded',
      held(OTHER_SESSION),
      expect.stringMatching(/^not-started 0 /),
    ])
  })

  it('should not discard workouts under way', () => {
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      ...startAndEnter(3),
      'workouts',
      'discard',
      'workouts',
    ])

    expect(results[7]).toBe(results[5])
  })
})
