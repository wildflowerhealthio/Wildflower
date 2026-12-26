import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildHostCDriver,
  type HostCDriver,
  numRunsFor,
} from '@wildflowerhealthio/kitchen-sink/test'
import { Session } from '@wildflowerhealthio/watch-lifts-core-js/pkjs'
import * as fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'

import { sessionArbitrary, wireText } from './session-arbitrary.ts'
import {
  lastWorkoutsOf,
  type ModelEntry,
  play,
  pressesArbitrary,
  setNumberOf,
  STARTED_AT,
} from './workouts-model.ts'

// timeline.c lays the workouts out as one line of stops. It needs no SDK:
// buildHostCDriver compiles it with the host C compiler under the sanitizers,
// driven through workouts-driver.c, one scenario (a session, then steps) per
// command line.
const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')

let driver: HostCDriver

beforeAll(() => {
  driver = buildHostCDriver({
    name: 'watch-lifts-timeline',
    sources: [
      join(packageDir, 'test/workouts-driver.c'),
      join(packageDir, 'src/c/bar-loading.c'),
      join(packageDir, 'src/c/finished-workout-wire.c'),
      join(packageDir, 'src/c/rest.c'),
      join(packageDir, 'src/c/timeline.c'),
      join(packageDir, 'src/c/heart-rate-trace.c'),
      join(packageDir, 'src/c/workouts.c'),
      join(packageDir, 'src/c/workouts-persisted.c'),
      join(packageDir, 'src/c/workouts-text.c'),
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

/** What the driver's `timeline` step prints, split at the stop that is now. */
interface TimelineParts {
  readonly past: ReadonlyArray<string>
  readonly now: string | undefined
  readonly toCome: ReadonlyArray<string>
}

const timelinePartsOf = (timelineText: string): TimelineParts => {
  const [nowText = '', stopsText = ''] = timelineText.split(' | ')
  const now = Number(nowText.replace('now ', ''))
  const stops = stopsText.split(', ')
  return { past: stops.slice(0, now), now: stops[now], toCome: stops.slice(now + 1) }
}

/** The timeline of `session` after `steps`. */
const timelineAfter = (session: Session.Type, steps: ReadonlyArray<string>): TimelineParts =>
  timelinePartsOf(runScenario(session, [...steps, 'timeline']).at(-1) ?? '')

const kindOf = (stopText: string): string => stopText.split(' ')[0] ?? ''
const exerciseOf = (stopText: string): string => stopText.split(' ')[1] ?? ''
const isHeading = (stopText: string): boolean => kindOf(stopText) === 'exercise'

const PAST_KINDS: ReadonlyArray<string> = ['start', 'exercise', 'set', 'sit-out']
const TO_COME_KINDS: ReadonlyArray<string> = ['exercise', 'turn', 'finish']

const entryStopTexts = (entries: ReadonlyArray<ModelEntry>): ReadonlyArray<string> =>
  entries.map((entry, index) =>
    entry.kind === 'sit-out'
      ? `sit-out ${entry.exercise} ${entry.lifter} ${entry.enteredAfterSeconds}`
      : `set ${entry.exercise} ${entry.lifter} ${setNumberOf(entries, index)} ${entry.reps} ${entry.enteredAfterSeconds}`
  )

const twoSets: Session.PlannedExercise = { load: 60, sets: 2, reps: 5 }

/** Two sets each at Squat and Bench Press; at Deadlift one lifter alone. */
const SESSION: Session.Type = {
  id: '0123456789abcdef',
  unit: '[lb_av]',
  barWeight: 45,
  lifters: [{ name: 'Ruth' }, { name: 'Chloe' }],
  exercises: [
    { exerciseId: 'squat', name: 'Squat', planned: [twoSets, twoSets] },
    { exerciseId: 'bench-press', name: 'Bench Press', planned: [twoSets, twoSets] },
    { exerciseId: 'deadlift', name: 'Deadlift', planned: [null, twoSets] },
  ],
}

const everySetOfSession: ReadonlyArray<string> = Array.from(
  { length: 10 },
  (_, index) => `enter 5 ${STARTED_AT + 60 * (index + 1)}`
)

describe('timeline_make', () => {
  it('should be the start, then every set in the order the lifters alternate, before the workouts start', () => {
    expect(timelineAfter(SESSION, [])).toEqual({
      past: [],
      now: 'start',
      toCome: [
        'exercise 0',
        'turn 0 0 0',
        'turn 0 1 0',
        'turn 0 0 1',
        'turn 0 1 1',
        'exercise 1',
        'turn 1 0 0',
        'turn 1 1 0',
        'turn 1 0 1',
        'turn 1 1 1',
        'exercise 2',
        'turn 2 1 0',
        'turn 2 1 1',
        'finish',
      ],
    })
  })

  it('should be, with an exercise left part-done, the entries as made, the turn, the rest of the chosen exercise, then what is left of the others in the session order', () => {
    const timeline = timelineAfter(SESSION, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `choose 2 ${STARTED_AT + 70}`,
      `enter 4 ${STARTED_AT + 120}`,
    ])

    expect(timeline).toEqual({
      past: ['start', 'exercise 0', 'set 0 0 0 5 60', 'exercise 2', 'set 2 1 0 4 120'],
      now: 'turn 2 1 1',
      toCome: [
        'exercise 0',
        'turn 0 1 0',
        'turn 0 0 1',
        'turn 0 1 1',
        'exercise 1',
        'turn 1 0 0',
        'turn 1 1 0',
        'turn 1 0 1',
        'turn 1 1 1',
        'finish',
      ],
    })
  })

  it('should head the turn with its exercise when the entry before it is at another, and count a sit-out among the entries', () => {
    const { past, now, toCome } = timelineAfter(SESSION, [
      `start ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `sit-out 1 ${STARTED_AT + 90}`,
      `choose 1 ${STARTED_AT + 100}`,
    ])

    expect({ past, now, next: toCome[0] }).toEqual({
      past: ['start', 'exercise 0', 'set 0 0 0 5 60', 'sit-out 0 1 90', 'exercise 1'],
      now: 'turn 1 0 0',
      next: 'turn 1 1 0',
    })
  })

  it.each([
    ['when no set is left', everySetOfSession],
    ['of finished workouts, whatever sets were left', [...everySetOfSession.slice(0, 3), 'finish']],
  ])('should be the entries, then the finish, which is now, %s', (_, steps) => {
    const { past, now, toCome } = timelineAfter(SESSION, [`start ${STARTED_AT}`, ...steps])

    const entered = steps.filter((step) => step !== 'finish')
    expect({ sets: past.filter((stop) => kindOf(stop) === 'set').length, now, toCome }).toEqual({
      sets: entered.length,
      now: 'finish',
      toCome: [],
    })
  })

  it('should hold a heading before every set of the largest session, done an exercise at a time in turns', () => {
    // Arrange: every cap, and another exercise chosen before each set.
    const largest: Session.Type = {
      ...SESSION,
      exercises: Array.from({ length: Session.MAX_EXERCISES }, (_, exercise) => ({
        exerciseId: String(exercise),
        name: String(exercise),
        planned: SESSION.lifters.map(() => ({ load: 60, sets: Session.MAX_SETS, reps: 5 })),
      })),
    }
    const everySet = Session.MAX_EXERCISES * Session.MAX_LIFTERS * Session.MAX_SETS

    // Act
    const { past, now } = timelineAfter(largest, [
      `start ${STARTED_AT}`,
      ...Array.from({ length: everySet }, (_, set) => [
        `choose ${set % Session.MAX_EXERCISES} ${STARTED_AT + set}`,
        `enter 5 ${STARTED_AT + set}`,
      ]).flat(),
    ])

    // Assert
    expect(past.map(kindOf)).toEqual([
      'start',
      ...Array.from({ length: everySet }, () => ['exercise', 'set']).flat(),
    ])
    expect(now).toBe('finish')
  })

  it('should have, after any presses, the entries as made behind now, and the turns then taken ahead of it when each set is entered in full', () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesArbitrary, (session, presses) => {
        // Arrange
        const played = play(session, presses)
        const { entries } = lastWorkoutsOf(played)
        const everySet = Session.MAX_EXERCISES * Session.MAX_LIFTERS * Session.MAX_SETS
        const longAfter = STARTED_AT + 60 * 400

        // Act: the timeline, then every set left entered, the turn before each.
        const results = runScenario(session, [
          `start ${STARTED_AT}`,
          ...played.map(({ step }) => step),
          'timeline',
          ...Array.from({ length: everySet }, (_, index) => [
            'turn',
            `enter-short 0 ${longAfter + index}`,
          ]).flat(),
        ])

        // Assert
        const { past, now, toCome } = timelinePartsOf(results[1 + played.length] ?? '')
        const turnsTaken = results
          .slice(2 + played.length)
          .filter((_, index) => index % 2 === 0)
          .filter((turn) => turn !== 'none')
          .map((turn) => `turn ${turn}`)
        expect(past.filter((stop) => !isHeading(stop))).toEqual([
          'start',
          ...entryStopTexts(entries),
        ])
        expect([now, ...toCome].filter((stop) => stop !== undefined && !isHeading(stop))).toEqual([
          ...turnsTaken,
          'finish',
        ])
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should head each run of stops at one exercise once, before, during and after the workouts', () => {
    fc.assert(
      fc.property(
        sessionArbitrary,
        pressesArbitrary,
        fc.constantFrom('not started', 'under way', 'finished'),
        (session, presses, phase) => {
          const steps = [`start ${STARTED_AT}`, ...play(session, presses).map(({ step }) => step)]
          const {
            past,
            now = '',
            toCome,
          } = timelineAfter(session, [
            ...(phase === 'not started' ? [] : steps),
            ...(phase === 'finished' ? ['finish'] : []),
          ])

          const stops = [...past, now, ...toCome]
          const atAnExercise = stops.filter(
            (stop) => kindOf(stop) !== 'start' && kindOf(stop) !== 'finish'
          )
          const underHeadings = atAnExercise.filter((stop) => !isHeading(stop))
          const runs = underHeadings.flatMap((stop, index) => {
            const stopBefore = underHeadings[index - 1]
            return stopBefore !== undefined && exerciseOf(stopBefore) === exerciseOf(stop)
              ? [stop]
              : [`exercise ${exerciseOf(stop)}`, stop]
          })
          expect(atAnExercise).toEqual(runs)
          expect([stops[0], stops.at(-1)]).toEqual(['start', 'finish'])
        }
      ),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should have one stop that is now, past stops only before it and none after', () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesArbitrary, (session, presses) => {
        const steps = play(session, presses).map(({ step }) => step)

        const results = runScenario(session, [
          'timeline',
          `start ${STARTED_AT}`,
          ...steps.flatMap((step) => [step, 'timeline', 'turn']),
        ])

        const beforeStart = timelinePartsOf(results[0] ?? '')
        expect([beforeStart.past, beforeStart.now]).toEqual([[], 'start'])
        for (const index of steps.keys()) {
          const { past, now, toCome } = timelinePartsOf(results[3 + 3 * index] ?? '')
          const turn = results[4 + 3 * index]
          expect(now).toBe(turn === 'none' ? 'finish' : `turn ${turn}`)
          expect(past.map(kindOf).filter((kind) => !PAST_KINDS.includes(kind))).toEqual([])
          expect(toCome.map(kindOf).filter((kind) => !TO_COME_KINDS.includes(kind))).toEqual([])
        }
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })
})
