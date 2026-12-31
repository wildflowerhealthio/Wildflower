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
  lastWorkoutsOf,
  modelTurn,
  plannedAt,
  play,
  pressesWithSetsStartedArbitrary,
  STARTED_AT,
} from './workouts-model.ts'

// rest.c reads the rest of the lifter whose turn it is, and the moment the
// watch vibrates, from the sets entered. It needs no SDK: buildHostCDriver
// compiles it with the host C compiler under the sanitizers, driven through
// workouts-driver.c, one scenario (a session, then steps) per command line.
// The examples follow the Rest rule sentence by sentence.
const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')

let driver: HostCDriver

beforeAll(() => {
  driver = buildHostCDriver({
    name: 'watch-lifts-rest',
    sources: [
      join(packageDir, 'test/workouts-driver.c'),
      join(packageDir, 'src/c/rest.c'),
      join(packageDir, 'src/c/heart-rate-trace.c'),
      join(packageDir, 'src/c/workouts.c'),
      join(packageDir, 'src/c/workouts-persisted.c'),
      join(packageDir, 'src/c/workouts-text.c'),
      join(packageDir, 'src/c/finished-workout-wire.c'),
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

const THREE_MINUTES_IN_SECONDS = 180
const FIVE_MINUTES_IN_SECONDS = 300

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
  planned: [
    { load: 60, sets: 5, reps: 5 },
    { load: 65, sets: 5, reps: 5 },
  ],
}

const PAIR_AT_SQUAT = sessionOf(['Salk', 'Curie'], [SQUAT])

/** One set each at the first exercise, so the third turn is at the second. */
const PAIR_AT_DEADLIFT_THEN_SQUAT = sessionOf(
  ['Salk', 'Curie'],
  [
    {
      exerciseId: 'deadlift',
      name: 'Deadlift',
      planned: [
        { load: 85, sets: 1, reps: 5 },
        { load: 85, sets: 1, reps: 5 },
      ],
    },
    SQUAT,
  ]
)

const SALK_ALONE = sessionOf(['Salk'], [{ ...SQUAT, planned: [{ load: 60, sets: 5, reps: 5 }] }])

/** A rest as the driver's `rest` step prints it. */
const restText = (lifter: number, since: number, lengthSeconds: number): string =>
  `${lifter} ${since} ${lengthSeconds}`

describe('rest_before_turn', () => {
  it('should have no rest before the first set of the lifter whose turn it is', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      'rest',
      `start ${STARTED_AT}`,
      'rest',
      `enter 5 ${STARTED_AT + 60}`,
      'turn',
      'rest',
    ])

    expect(results).toEqual(['none', 'started', 'none', 'entered', '0 1 0', 'none'])
  })

  it("should run from the lifter's own last set, the other lifter's set being part of it", () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `enter 5 ${STARTED_AT + 150}`,
      'turn',
      'rest',
    ])

    expect(results.slice(3)).toEqual([
      '0 0 1',
      restText(0, STARTED_AT + 60, THREE_MINUTES_IN_SECONDS),
    ])
  })

  it('should run from a set at the exercise before, when the turn is at the next', () => {
    const results = runScenario(PAIR_AT_DEADLIFT_THEN_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `enter 5 ${STARTED_AT + 150}`,
      'turn',
      'rest',
    ])

    expect(results.slice(3)).toEqual([
      '1 0 0',
      restText(0, STARTED_AT + 60, THREE_MINUTES_IN_SECONDS),
    ])
  })

  it('should ask 3 minutes after a set that reached its reps and 5 after one that fell short', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `enter 4 ${STARTED_AT + 150}`,
      'rest',
      `enter 5 ${STARTED_AT + 240}`,
      'rest',
    ])

    expect([results[3], results[5]]).toEqual([
      restText(0, STARTED_AT + 60, THREE_MINUTES_IN_SECONDS),
      restText(1, STARTED_AT + 150, FIVE_MINUTES_IN_SECONDS),
    ])
  })

  it('should ask 3 minutes after a set of more reps than asked for', () => {
    const results = runScenario(SALK_ALONE, [
      `start ${STARTED_AT}`,
      `enter 8 ${STARTED_AT + 60}`,
      'rest',
    ])

    expect(results[2]).toBe(restText(0, STARTED_AT + 60, THREE_MINUTES_IN_SECONDS))
  })

  it('should ask 5 minutes after a set attempted with no rep made', () => {
    const results = runScenario(SALK_ALONE, [
      `start ${STARTED_AT}`,
      `enter 0 ${STARTED_AT + 60}`,
      'rest',
    ])

    expect(results[2]).toBe(restText(0, STARTED_AT + 60, FIVE_MINUTES_IN_SECONDS))
  })

  it('should have no rest once no turn is left, and once the workouts are finished', () => {
    const oneSetEach = sessionOf(
      ['Salk', 'Curie'],
      [
        {
          ...SQUAT,
          planned: [
            { load: 60, sets: 1, reps: 5 },
            { load: 65, sets: 1, reps: 5 },
          ],
        },
      ]
    )

    const results = runScenario(oneSetEach, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `enter 5 ${STARTED_AT + 150}`,
      'turn',
      'rest',
      'finish',
      'rest',
    ])

    expect(results.slice(3)).toEqual(['none', 'none', 'finished', 'none'])
  })
})

describe('rest_of_lifter', () => {
  it('should run for both lifters from the end of their own last set, and stop for the one whose set is under way', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      'rest-of 1',
      `enter 4 ${STARTED_AT + 150}`,
      'rest-of 0',
      'rest-of 1',
      `start-set ${STARTED_AT + 200}`,
      'rest-of 0',
      'rest-of 1',
      'cancel-set-start',
      'rest-of 0',
      'finish',
      'rest-of 0',
    ])

    const restOfSalk = restText(0, STARTED_AT + 60, THREE_MINUTES_IN_SECONDS)
    const restOfCurie = restText(1, STARTED_AT + 150, FIVE_MINUTES_IN_SECONDS)
    expect(results.slice(2)).toEqual([
      'none',
      'entered',
      restOfSalk,
      restOfCurie,
      'set-started',
      'none',
      restOfCurie,
      'cancelled',
      restOfSalk,
      'finished',
      'none',
    ])
  })
})

describe('a set out of turn', () => {
  it("should leave no rest before the turn and nothing to vibrate for while it is under way, though the other lifter's runs", () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `enter 5 ${STARTED_AT + 100}`,
      `start-set-of 1 ${STARTED_AT + 150}`,
      'rest',
      'vibration-at',
      'rest-of 0',
      `enter 5 ${STARTED_AT + 180}`,
      'rest',
      'vibration-at',
      'rest-before 0 1 1',
    ])

    const restOfSalk = restText(0, STARTED_AT + 60, THREE_MINUTES_IN_SECONDS)
    expect(results.slice(4)).toEqual([
      'none',
      'none',
      restOfSalk,
      'entered',
      restOfSalk,
      String(STARTED_AT + 60 + THREE_MINUTES_IN_SECONDS),
      '50',
    ])
  })
})

describe('rest_before_entered_set', () => {
  it("should be from the end of the lifter's set before, at whichever exercise, to the start of this one", () => {
    const results = runScenario(PAIR_AT_DEADLIFT_THEN_SQUAT, [
      `start ${STARTED_AT}`,
      `start-set ${STARTED_AT + 20}`,
      `enter 5 ${STARTED_AT + 60}`,
      `start-set ${STARTED_AT + 80}`,
      `enter 5 ${STARTED_AT + 120}`,
      `start-set ${STARTED_AT + 250}`,
      `enter 5 ${STARTED_AT + 290}`,
      'rest-before 0 0 0',
      'rest-before 0 1 0',
      'rest-before 1 0 0',
    ])

    expect(results.slice(-3)).toEqual(['none', 'none', '190'])
  })

  it('should not be known for a set whose own time is not', () => {
    const results = runScenario(SALK_ALONE, [
      `start ${STARTED_AT}`,
      `start-set ${STARTED_AT + 20}`,
      `enter 5 ${STARTED_AT + 60}`,
      `start-set ${STARTED_AT + 200}`,
      `enter 5 ${STARTED_AT + 201}`,
      'rest-before 0 0 1',
    ])

    expect(results.at(-1)).toBe('none')
  })
})

describe('a rest and a warm-up', () => {
  /** Salk and Curie each lift their deadlift, then Salk warms up for the squat from 300 seconds to 360. */
  const AFTER_SALKS_WARM_UP: ReadonlyArray<string> = [
    `start ${STARTED_AT}`,
    `start-set ${STARTED_AT + 20}`,
    `enter 5 ${STARTED_AT + 60}`,
    `start-set ${STARTED_AT + 80}`,
    `enter 5 ${STARTED_AT + 120}`,
    `start-warm-up-of 0 ${STARTED_AT + 300}`,
  ]

  it('should run from the set before until the warm-up starts, stop while it is under way, and run from its end', () => {
    const results = runScenario(PAIR_AT_DEADLIFT_THEN_SQUAT, [
      ...AFTER_SALKS_WARM_UP.slice(0, -1),
      'rest-of 0',
      AFTER_SALKS_WARM_UP.at(-1) ?? '',
      'rest-of 0',
      `enter-warm-up ${STARTED_AT + 360}`,
      'rest-of 0',
      'rest-before-warm-up 1 0',
    ])

    expect(results.slice(5)).toEqual([
      restText(0, STARTED_AT + 60, 180),
      'warm-up-started',
      'none',
      'entered',
      `${restText(0, STARTED_AT + 360, 0)} after-warm-up`,
      '240',
    ])
  })

  it('should never be rested enough after a warm-up, nor vibrate for it', () => {
    const results = runScenario(PAIR_AT_DEADLIFT_THEN_SQUAT, [
      ...AFTER_SALKS_WARM_UP,
      `enter-warm-up ${STARTED_AT + 360}`,
      `start-warm-up-of 1 ${STARTED_AT + 370}`,
      `enter-warm-up ${STARTED_AT + 380}`,
      'rest',
      `rested ${STARTED_AT + 360 + 3600}`,
      'vibration-at',
    ])

    expect(results.slice(-3)).toEqual([
      `${restText(0, STARTED_AT + 360, 0)} after-warm-up`,
      '3600 not-enough',
      'none',
    ])
  })

  it('should end at the start of the first set after it, which is rested from the warm-up', () => {
    const results = runScenario(PAIR_AT_DEADLIFT_THEN_SQUAT, [
      ...AFTER_SALKS_WARM_UP,
      `enter-warm-up ${STARTED_AT + 360}`,
      `start-set-of 0 ${STARTED_AT + 400}`,
      `enter 5 ${STARTED_AT + 430}`,
      'rest-before 1 0 0',
      'rest-of 0',
    ])

    expect(results.slice(-2)).toEqual(['40', restText(0, STARTED_AT + 430, 180)])
  })
})

describe('rest_rested_enough', () => {
  it('should say enough from the second the rest has run its length, and count on', () => {
    const since = STARTED_AT + 60
    const results = runScenario(SALK_ALONE, [
      `start ${STARTED_AT}`,
      `enter 5 ${since}`,
      `rested ${since}`,
      `rested ${since + THREE_MINUTES_IN_SECONDS - 1}`,
      `rested ${since + THREE_MINUTES_IN_SECONDS}`,
      `rested ${since + 642}`,
    ])

    expect(results.slice(2)).toEqual(['0 not-enough', '179 not-enough', '180 enough', '642 enough'])
  })

  it("should count nothing while the watch's clock, set back, is before the set", () => {
    const results = runScenario(SALK_ALONE, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `rested ${STARTED_AT + 10}`,
    ])

    expect(results[2]).toBe('0 not-enough')
  })
})

describe('rest_vibration_at', () => {
  it('should be the moment the lifter whose turn it is has rested enough', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `enter 4 ${STARTED_AT + 150}`,
      'vibration-at',
      `enter 5 ${STARTED_AT + 260}`,
      'vibration-at',
    ])

    expect([results[3], results[5]]).toEqual([
      String(STARTED_AT + 60 + THREE_MINUTES_IN_SECONDS),
      String(STARTED_AT + 150 + FIVE_MINUTES_IN_SECONDS),
    ])
  })

  it('should be 3 minutes after each set of a lifter alone', () => {
    const results = runScenario(SALK_ALONE, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      'vibration-at',
      `enter 5 ${STARTED_AT + 300}`,
      'vibration-at',
    ])

    expect([results[2], results[4]]).toEqual([
      String(STARTED_AT + 60 + THREE_MINUTES_IN_SECONDS),
      String(STARTED_AT + 300 + THREE_MINUTES_IN_SECONDS),
    ])
  })

  it.each([
    ['a second before the rest is over', THREE_MINUTES_IN_SECONDS - 1, true],
    ['the second the rest is over', THREE_MINUTES_IN_SECONDS, false],
    ['after the rest is over', THREE_MINUTES_IN_SECONDS + 45, false],
  ])(
    "should vibrate only for a turn that arrives before the rest is over: the other lifter's set entered %s",
    (_, secondsAfterOwnSet, vibrates) => {
      const ownSetAt = STARTED_AT + 60

      const results = runScenario(PAIR_AT_SQUAT, [
        `start ${STARTED_AT}`,
        `enter 5 ${ownSetAt}`,
        `enter 5 ${ownSetAt + secondsAfterOwnSet}`,
        'rest',
        'vibration-at',
      ])

      expect(results.slice(3)).toEqual([
        restText(0, ownSetAt, THREE_MINUTES_IN_SECONDS),
        vibrates ? String(ownSetAt + THREE_MINUTES_IN_SECONDS) : 'none',
      ])
    }
  )

  it('should not vibrate while a set is under way, and be due again once its start is cancelled', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `enter 5 ${STARTED_AT + 150}`,
      `start-set ${STARTED_AT + 160}`,
      'vibration-at',
      'cancel-set-start',
      'vibration-at',
    ])

    expect(results.slice(4)).toEqual([
      'none',
      'cancelled',
      String(STARTED_AT + 60 + THREE_MINUTES_IN_SECONDS),
    ])
  })

  it('should not vibrate when the turn arrives by a sit-out after the rest is over', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `sit-out 1 ${STARTED_AT + 60 + THREE_MINUTES_IN_SECONDS + 5}`,
      'turn',
      'vibration-at',
    ])

    expect(results.slice(3)).toEqual(['0 0 1', 'none'])
  })

  it('should not vibrate before the first set of the lifter whose turn it is', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      'vibration-at',
      `start ${STARTED_AT}`,
      'vibration-at',
      `enter 5 ${STARTED_AT + 60}`,
      'vibration-at',
    ])

    expect(results).toEqual(['none', 'started', 'none', 'entered', 'none'])
  })

  it('should vibrate for the turn an entry taken back returns to', () => {
    const results = runScenario(PAIR_AT_SQUAT, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `enter 5 ${STARTED_AT + 150}`,
      `enter 5 ${STARTED_AT + 400}`,
      'vibration-at',
      'take-back',
      'vibration-at',
    ])

    expect(results.slice(4)).toEqual([
      'none',
      'taken-back',
      String(STARTED_AT + 60 + THREE_MINUTES_IN_SECONDS),
    ])
  })
})

/** Something a lifter does at the watch, a while after the press before. */
type Press =
  | { readonly kind: 'enter'; readonly repsShort: number; readonly secondsLater: number }
  | { readonly kind: 'sit-out'; readonly lifterSeed: number; readonly secondsLater: number }
  | { readonly kind: 'take-back' }

/** From a double press's second to well past the longest rest. */
const secondsLaterArbitrary = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: 1, max: 120 }) },
  { weight: 2, arbitrary: fc.integer({ min: 121, max: 400 }) }
)

const pressesArbitrary: fc.Arbitrary<ReadonlyArray<Press>> = fc.array(
  fc.oneof(
    {
      weight: 8,
      arbitrary: fc.record({
        kind: fc.constant('enter' as const),
        // Most sets reach their reps.
        repsShort: fc.oneof(
          { weight: 2, arbitrary: fc.constant(0) },
          { weight: 1, arbitrary: fc.integer({ min: 1, max: 99 }) }
        ),
        secondsLater: secondsLaterArbitrary,
      }),
    },
    {
      weight: 1,
      arbitrary: fc.record({
        kind: fc.constant('sit-out' as const),
        lifterSeed: fc.nat(),
        secondsLater: secondsLaterArbitrary,
      }),
    },
    { weight: 2, arbitrary: fc.constant<Press>({ kind: 'take-back' }) }
  ),
  { maxLength: 40 }
)

/** An entry the watch took, as the rest rule reads it. */
type TakenEntry =
  | {
      readonly kind: 'set'
      readonly lifter: number
      readonly reachedItsReps: boolean
      readonly at: number
    }
  | { readonly kind: 'sit-out'; readonly at: number }

/** The driver steps of `presses` after a start at `STARTED_AT`, the turn asked for before each. */
const stepsOf = (session: Session.Type, presses: ReadonlyArray<Press>): ReadonlyArray<string> => {
  let now = STARTED_AT
  return [
    `start ${STARTED_AT}`,
    ...presses.flatMap((press) => {
      if (press.kind === 'take-back') {
        return ['turn', 'take-back']
      }
      now += press.secondsLater
      return press.kind === 'enter'
        ? ['turn', `enter-short ${press.repsShort} ${now}`]
        : ['turn', `sit-out ${press.lifterSeed % session.lifters.length} ${now}`]
    }),
  ]
}

/** The entries standing after `presses`, read from what the driver answered each with. */
const entriesStanding = (
  presses: ReadonlyArray<Press>,
  results: ReadonlyArray<string>
): ReadonlyArray<TakenEntry> => {
  const entries: Array<TakenEntry> = []
  let now = STARTED_AT
  presses.forEach((press, index) => {
    const turn = results[1 + 2 * index] ?? ''
    const answer = results[2 + 2 * index]
    if (press.kind === 'take-back') {
      if (answer === 'taken-back') {
        entries.pop()
      }
      return
    }
    now += press.secondsLater
    if (press.kind === 'enter' && answer === 'entered') {
      const lifter = Number(turn.split(' ')[1])
      entries.push({ kind: 'set', lifter, reachedItsReps: press.repsShort === 0, at: now })
    } else if (press.kind === 'sit-out' && answer === 'sat-out') {
      entries.push({ kind: 'sit-out', at: now })
    }
  })
  return entries
}

describe('the rest rule, over any presses', () => {
  it("should rest the lifter whose turn it is from their own last set, 3 minutes after one that reached its reps and 5 after one that fell short, and vibrate then unless the turn's arrival was later", () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesArbitrary, (session, presses) => {
        const results = runScenario(session, [
          ...stepsOf(session, presses),
          'turn',
          'rest',
          'vibration-at',
        ])

        const [turn = '', rest, vibrationAt] = results.slice(-3)
        const entries = entriesStanding(presses, results)
        const lifterOfTurn = turn === 'none' ? null : Number(turn.split(' ')[1])
        const ownLastSet = entries.findLast(
          (entry) => entry.kind === 'set' && entry.lifter === lifterOfTurn
        )
        if (ownLastSet === undefined || ownLastSet.kind !== 'set' || lifterOfTurn === null) {
          expect([rest, vibrationAt]).toEqual(['none', 'none'])
          return
        }
        const lengthSeconds = ownLastSet.reachedItsReps
          ? THREE_MINUTES_IN_SECONDS
          : FIVE_MINUTES_IN_SECONDS
        const restedEnoughAt = ownLastSet.at + lengthSeconds
        const turnCameAt = entries.at(-1)?.at ?? STARTED_AT
        expect([rest, vibrationAt]).toEqual([
          restText(lifterOfTurn, ownLastSet.at, lengthSeconds),
          turnCameAt < restedEnoughAt ? String(restedEnoughAt) : 'none',
        ])
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it("should run from the lifter's own latest set standing, with its reps as last changed, whichever exercise was chosen, until their next is started", () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesWithSetsStartedArbitrary, (session, presses) => {
        // Arrange
        const played = play(session, presses)
        const workouts = lastWorkoutsOf(played)

        // Act
        const rest = runScenario(session, [
          `start ${STARTED_AT}`,
          ...played.map(({ step }) => step),
          'rest',
        ]).at(-1)

        // Assert
        const turn = modelTurn(session, workouts)
        const ownLastSet = workouts.entries
          .filter((entry) => entry.kind === 'set')
          .findLast(({ lifter }) => lifter === turn?.lifter)
        // The set under way is of the lifter whose turn it is: their rest is over.
        if (ownLastSet === undefined || workouts.startedSet !== null) {
          expect(rest).toBe('none')
          return
        }
        const { exercise, lifter, reps, enteredAfterSeconds } = ownLastSet
        const reachedItsReps = reps >= (plannedAt(session, exercise, lifter)?.reps ?? 0)
        expect(rest).toBe(
          restText(
            lifter,
            STARTED_AT + enteredAfterSeconds,
            reachedItsReps ? THREE_MINUTES_IN_SECONDS : FIVE_MINUTES_IN_SECONDS
          )
        )
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should give the rest and the vibration there were before an entry, once it is taken back', () => {
    fc.assert(
      fc.property(
        sessionArbitrary,
        pressesArbitrary,
        fc.integer({ min: 0, max: 99 }),
        (session, presses, repsShort) => {
          const steps = stepsOf(session, presses)
          const longAfter = STARTED_AT + 40 * 400 + 1

          const results = runScenario(session, [
            ...steps,
            'rest',
            'vibration-at',
            `enter-short ${repsShort} ${longAfter}`,
            'take-back',
            'rest',
            'vibration-at',
          ])

          const [restBefore, vibrationBefore, entered, takenBack, restAfter, vibrationAfter] =
            results.slice(-6)
          fc.pre(entered === 'entered')
          expect([takenBack, restAfter, vibrationAfter]).toEqual([
            'taken-back',
            restBefore,
            vibrationBefore,
          ])
        }
      ),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })
})
