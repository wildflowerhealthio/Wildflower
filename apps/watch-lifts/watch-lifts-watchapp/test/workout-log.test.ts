import { type HostCDriver, numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Session } from '@wildflowerhealthio/watch-lifts-core-js/pkjs'
import * as fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'

import { ALONE, buildLogDriver, NEW_SESSION, PAIR, twoSets } from './log-driver.ts'
import { sessionArbitrary, wireText } from './session-arbitrary.ts'
import {
  canWarmUp,
  hasBegun,
  exerciseUnderWay,
  hasSetsLeft,
  lastWorkoutsOf,
  type ModelEntry,
  type ModelWorkouts,
  modelTurn,
  NOTHING_ENTERED,
  play,
  pressesArbitrary,
  pressesWithWarmUpsArbitrary,
  setNumberOf,
  STARTED_AT,
} from './workouts-model.ts'

let driver: HostCDriver

beforeAll(() => {
  driver = buildLogDriver('watch-lifts-workout-log')
})

afterAll(() => {
  driver.dispose()
})

/** What the driver's `log` step prints. */
interface Log {
  readonly lines: ReadonlyArray<string>
  readonly end: string
  readonly choices: ReadonlyArray<string>
}

const listOf = (text: string | undefined): ReadonlyArray<string> =>
  text === undefined || text === '' ? [] : text.split(', ')

/** The log of `session` once `steps` are done and the window opened. */
const logAfter = (session: Session.Type, steps: ReadonlyArray<string>): Log => {
  const text =
    driver
      .run([`arrive ${wireText(session)}`, ...steps, 'open', 'log'].join('; '))
      .split('; ')
      .at(-1) ?? ''
  const [lines, end = '', choices] = text.split(' | ')
  return { lines: listOf(lines), end, choices: listOf(choices) }
}

const START = `start ${STARTED_AT}`

describe('workout_log_make', () => {
  it('should wait for a plan with no line and nothing to choose while no session is held', () => {
    expect(driver.run('open; log')).toBe('opened;  | waits-for-plan | ')
  })

  it('should be the plan and Start before the workouts are started', () => {
    expect(logAfter(PAIR, [])).toEqual({ lines: ['plan'], end: 'shows-plan', choices: ['start'] })
  })

  it('should offer every exercise, and nothing to finish, until one is chosen', () => {
    expect(logAfter(PAIR, [START])).toEqual({
      lines: ['plan', 'wearer'],
      end: 'asks-exercise',
      choices: ['exercise 0', 'exercise 1', 'exercise 2'],
    })
    expect(logAfter(ALONE, [START]).lines).toEqual(['plan'])
  })

  it("should ask who goes first at an exercise chosen, then offer the warm-up and set of whoever's turn it is before the other's", () => {
    const chosen = [START, `choose 1 ${STARTED_AT}`]

    expect(logAfter(PAIR, chosen)).toEqual({
      lines: ['cancel-workout', 'plan', 'wearer', 'exercise 1'],
      end: 'offers-set who-goes-first',
      choices: [
        'warm-up-of 0',
        'set-of 0',
        'warm-up-of 1',
        'set-of 1',
        'exercise 0',
        'exercise 2',
        'finish-early',
      ],
    })
    expect(logAfter(PAIR, [...chosen, `enter 5 ${STARTED_AT + 60}`])).toEqual({
      lines: ['cancel-workout', 'plan', 'wearer', 'exercise 1', 'set 1 0 0 5'],
      end: 'offers-set',
      choices: ['warm-up-of 1', 'set-of 1', 'set-of 0', 'exercise 0', 'exercise 2', 'finish-early'],
    })
  })

  it("should offer the other lifter's warm-up after one lifter's, and no warm-up to a lifter who has entered a set", () => {
    const salkWarmedUp = [
      START,
      `choose 1 ${STARTED_AT}`,
      `start-warm-up-of 0 ${STARTED_AT + 10}`,
      `enter-warm-up ${STARTED_AT + 70}`,
    ]

    expect(logAfter(PAIR, salkWarmedUp)).toEqual({
      lines: ['cancel-workout', 'plan', 'wearer', 'exercise 1', 'warm-up 1 0'],
      end: 'offers-set who-goes-first',
      choices: ['warm-up-of 1', 'set-of 1', 'set-of 0', 'exercise 0', 'exercise 2', 'finish-early'],
    })
    expect(
      logAfter(PAIR, [
        ...salkWarmedUp,
        `start-set-of 1 ${STARTED_AT + 80}`,
        `enter 5 ${STARTED_AT + 120}`,
      ]).choices
    ).toEqual(['set-of 0', 'set-of 1', 'exercise 0', 'exercise 2', 'finish-early'])
  })

  it('should offer only the lifter with sets left, and not ask who goes first of one', () => {
    expect(logAfter(PAIR, [START, `choose 2 ${STARTED_AT}`])).toEqual({
      lines: ['cancel-workout', 'plan', 'wearer', 'exercise 2'],
      end: 'offers-set',
      choices: ['warm-up-of 1', 'set-of 1', 'exercise 0', 'exercise 1', 'finish-early'],
    })
  })

  it('should have the line that cancels the workouts first once they have begun, and only until they are finished', () => {
    const begun = [START, `choose 0 ${STARTED_AT}`]
    const firstLineAfter = (steps: ReadonlyArray<string>): string | undefined =>
      logAfter(PAIR, steps).lines[0]

    expect([
      firstLineAfter([]),
      firstLineAfter([START]),
      firstLineAfter(begun),
      firstLineAfter([...begun, `enter 5 ${STARTED_AT + 60}`]),
      firstLineAfter([...begun, `enter 5 ${STARTED_AT + 60}`, 'finish']),
    ]).toEqual(['plan', 'plan', 'cancel-workout', 'cancel-workout', 'plan'])
  })

  it('should offer nothing while a set or a warm-up is under way', () => {
    expect(
      logAfter(PAIR, [START, `choose 0 ${STARTED_AT}`, `start-set-of 1 ${STARTED_AT + 5}`])
    ).toEqual({
      lines: ['cancel-workout', 'plan', 'wearer', 'exercise 0'],
      end: 'set-under-way',
      choices: [],
    })
    expect(
      logAfter(PAIR, [START, `choose 0 ${STARTED_AT}`, `start-warm-up-of 1 ${STARTED_AT + 5}`])
    ).toEqual({
      lines: ['cancel-workout', 'plan', 'wearer', 'exercise 0'],
      end: 'warm-up-under-way',
      choices: [],
    })
  })

  it('should ask for the next exercise once one is done, of those with sets left', () => {
    const squatDone = [1, 2, 3, 4].map((minute) => `enter 5 ${STARTED_AT + 60 * minute}`)

    const { end, choices } = logAfter(PAIR, [START, `choose 0 ${STARTED_AT}`, ...squatDone])

    expect({ end, choices }).toEqual({
      end: 'asks-exercise',
      choices: ['exercise 1', 'exercise 2', 'finish-early'],
    })
  })

  it('should add a line for the finish, then have the workouts discarded only until the phone has them all', () => {
    const finished = [START, `enter 5 ${STARTED_AT + 60}`, `enter 5 ${STARTED_AT + 90}`, 'finish']
    const lines = ['plan', 'wearer', 'exercise 0', 'set 0 0 0 5', 'set 0 1 0 5', 'finished']

    expect(logAfter(PAIR, finished)).toEqual({ lines, end: 'sending', choices: ['discard'] })
    expect(logAfter(PAIR, [...finished, 'received 0']).end).toBe('sending')
    expect(logAfter(PAIR, [...finished, 'received 0', 'received 1'])).toEqual({
      lines,
      end: 'on-phone',
      choices: [],
    })
  })

  it('should hold a heading before every set of the largest session, done an exercise at a time in turns', () => {
    // Arrange: every cap, and another exercise chosen before each set.
    const most = { ...twoSets, sets: Session.MAX_SETS }
    const largest: Session.Type = {
      ...PAIR,
      exercises: Array.from({ length: Session.MAX_EXERCISES }, (_, exercise) => ({
        exerciseId: String(exercise),
        name: String(exercise),
        planned: [most, most],
      })),
    }
    const sets = Session.MAX_EXERCISES * Session.MAX_LIFTERS * Session.MAX_SETS

    // Act
    const { lines, end } = logAfter(largest, [
      START,
      ...Array.from({ length: sets }, (_, set) => [
        `choose ${set % Session.MAX_EXERCISES} ${STARTED_AT + set}`,
        `enter 5 ${STARTED_AT + set}`,
      ]).flat(),
      'finish',
    ])

    // Assert
    expect(lines.map((line) => line.split(' ')[0])).toEqual([
      'plan',
      'wearer',
      ...Array.from({ length: sets }, () => ['exercise', 'set']).flat(),
      'finished',
    ])
    expect(end).toBe('sending')
  })

  /** The lines the README's words give `workouts` under way. */
  const expectedLines = (session: Session.Type, workouts: ModelWorkouts): ReadonlyArray<string> => {
    const lineOf = (entry: ModelEntry, index: number): string => {
      if (entry.kind === 'sit-out') {
        return `sit-out ${entry.exercise} ${entry.lifter}`
      }
      if (entry.kind === 'warm-up') {
        return `warm-up ${entry.exercise} ${entry.lifter}`
      }
      return `set ${entry.exercise} ${entry.lifter} ${setNumberOf(workouts.entries, index)} ${entry.reps}`
    }
    const underWay = exerciseUnderWay(session, workouts)
    return [
      ...(hasBegun(session, workouts) ? ['cancel-workout'] : []),
      'plan',
      ...(session.lifters.length > 1 ? ['wearer'] : []),
      ...workouts.entries.flatMap((entry, index) =>
        workouts.entries[index - 1]?.exercise === entry.exercise
          ? [lineOf(entry, index)]
          : [`exercise ${entry.exercise}`, lineOf(entry, index)]
      ),
      ...(underWay === null || underWay === workouts.entries.at(-1)?.exercise
        ? []
        : [`exercise ${underWay}`]),
    ]
  }

  /** What can be chosen in `workouts` under way, with no set started. */
  const expectedChoices = (
    session: Session.Type,
    workouts: ModelWorkouts
  ): ReadonlyArray<string> => {
    const { entries } = workouts
    const turn = modelTurn(session, workouts)
    if (turn === null) {
      return ['finish']
    }
    const underWay = exerciseUnderWay(session, workouts)
    const lifters = [...session.lifters.keys()]
    const sets =
      underWay === null
        ? []
        : [turn.lifter, ...lifters.filter((lifter) => lifter !== turn.lifter)].filter((lifter) =>
            hasSetsLeft(session, entries, underWay, lifter)
          )
    const others = [...session.exercises.keys()].filter(
      (exercise) =>
        exercise !== underWay &&
        lifters.some((lifter) => hasSetsLeft(session, entries, exercise, lifter))
    )
    return [
      ...sets.flatMap((lifter) => [
        ...(canWarmUp(session, workouts, lifter) ? [`warm-up-of ${lifter}`] : []),
        `set-of ${lifter}`,
      ]),
      ...others.map((exercise) => `exercise ${exercise}`),
      ...(hasBegun(session, workouts) ? ['finish-early'] : []),
    ]
  }

  it('should have, after any presses, every entry as made under its heading, warm-ups among them, and then only what can be done', () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesWithWarmUpsArbitrary, (session, presses) => {
        const played = play(session, presses)
        const workouts = lastWorkoutsOf(played)
        fc.pre(workouts.startedSet === null)

        const { lines, choices } = logAfter(session, [
          START,
          ...played
            .filter(({ answer }) => answer !== 'refused')
            .map(({ step }) =>
              step === 'take-back' || step === 'cancel-set-start' ? `${step} ${STARTED_AT}` : step
            ),
        ])

        expect({ lines, choices }).toEqual({
          lines: expectedLines(session, workouts),
          choices: expectedChoices(session, workouts),
        })
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should differ with a session waiting only by its choice, the last, wherever something is chosen', () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesArbitrary, (session, presses) => {
        fc.pre(session.id !== NEW_SESSION.id)
        const steps = [
          START,
          ...play(session, presses)
            .filter(({ answer }) => answer !== 'refused')
            .map(({ step }) => (step === 'take-back' ? `take-back ${STARTED_AT}` : step)),
        ]

        const without = logAfter(session, steps)
        const withNewPlan = logAfter(session, [...steps, `arrive ${wireText(NEW_SESSION)}`])

        expect(withNewPlan).toEqual({ ...without, choices: [...without.choices, 'new-plan'] })
      }),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it('should offer a warm-up taken back again only where its exercise is the one under way after', () => {
    const salkWarmedUp = [
      START,
      `start-warm-up-of 0 ${STARTED_AT}`,
      `enter-warm-up ${STARTED_AT + 60}`,
    ]
    const againAfter = (steps: ReadonlyArray<string>): ReadonlyArray<string> =>
      driver
        .run(
          [
            `arrive ${wireText(PAIR)}`,
            ...salkWarmedUp,
            ...steps,
            'offers-warm-up-again 0 0 60',
            `take-back-warm-up 0 0 60 ${STARTED_AT + 200}`,
            'open',
            'log',
          ].join('; ')
        )
        .split('; ')
        .slice(-4)

    // Still at Squat, the warm-up the last entry or not; then on at Bench
    // Press, where Curie has since lifted, Squat left with sets to come.
    expect(againAfter([])[0]).toBe('yes')
    expect(
      againAfter([`start-set-of 1 ${STARTED_AT + 70}`, `enter 5 ${STARTED_AT + 120}`])[0]
    ).toBe('yes')
    expect(
      againAfter([
        `choose 1 ${STARTED_AT + 70}`,
        `start-set-of 1 ${STARTED_AT + 80}`,
        `enter 5 ${STARTED_AT + 120}`,
      ])
    ).toEqual([
      'no',
      'taken-back',
      'opened',
      expect.stringMatching(
        /, exercise 1, set 1 1 0 5 \| offers-set \| warm-up-of 0, set-of 0, set-of 1, exercise 0,/
      ),
    ])
  })

  it('should offer a warm-up taken back again just as it says it will, after any presses', () => {
    fc.assert(
      fc.property(
        sessionArbitrary,
        pressesWithWarmUpsArbitrary,
        fc.nat(),
        (session, presses, seed) => {
          const played = play(session, presses)
          const workouts = lastWorkoutsOf(played)
          const warmUps = workouts.entries.flatMap((entry) =>
            entry.kind === 'warm-up' ? [entry] : []
          )
          const warmUp = warmUps[seed % Math.max(1, warmUps.length)]
          fc.pre(workouts.startedSet === null && warmUp !== undefined)
          if (warmUp === undefined) return
          const named = `${warmUp.exercise} ${warmUp.lifter} ${warmUp.enteredAfterSeconds}`

          const [offers, , , log = ''] = driver
            .run(
              [
                `arrive ${wireText(session)}`,
                START,
                ...played
                  .filter(({ answer }) => answer !== 'refused')
                  .map(({ step }) =>
                    step === 'take-back' || step === 'cancel-set-start'
                      ? `${step} ${STARTED_AT}`
                      : step
                  ),
                `offers-warm-up-again ${named}`,
                `take-back-warm-up ${named} ${STARTED_AT}`,
                'open',
                'log',
              ].join('; ')
            )
            .split('; ')
            .slice(-4)

          // Offered at its own exercise: the one whose heading is last.
          const [lines, end = '', choices] = log.split(' | ')
          const lastHeading = listOf(lines).findLast((line) => line.startsWith('exercise '))
          const isOffered =
            end.startsWith('offers-set') &&
            lastHeading === `exercise ${warmUp.exercise}` &&
            listOf(choices).includes(`warm-up-of ${warmUp.lifter}`)
          expect(offers).toBe(isOffered ? 'yes' : 'no')
        }
      ),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should start from nothing entered as the model does', () => {
    expect(expectedChoices(PAIR, NOTHING_ENTERED)).toEqual(logAfter(PAIR, [START]).choices)
  })
})
