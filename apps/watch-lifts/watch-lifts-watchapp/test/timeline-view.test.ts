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

// timeline-view.c says what each press does on the timeline, and state.c does
// it. buildHostCDriver builds the two against the stand-in in
// pebble-stand-in/, and state-driver.c presses the buttons as
// windows/timeline-window.c does, one scenario per command line.
const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')

let driver: HostCDriver

beforeAll(() => {
  driver = buildHostCDriver({
    name: 'watch-lifts-timeline-view',
    sources: [
      join(packageDir, 'test/state-driver.c'),
      join(packageDir, 'src/c/state.c'),
      join(packageDir, 'src/c/rest-vibration.c'),
      join(packageDir, 'src/c/rest.c'),
      join(packageDir, 'src/c/timeline.c'),
      join(packageDir, 'src/c/timeline-view.c'),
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

type Button = 'select' | 'up' | 'down' | 'back' | 'hold-up' | 'hold-down'

/** When the first press is made, in seconds since the epoch; each after it is 10 seconds later. */
const FIRST_PRESS_AT = 1_800_000_000

const pressSteps = (
  buttons: ReadonlyArray<Button>,
  firstAt = FIRST_PRESS_AT
): ReadonlyArray<string> =>
  buttons.map((button, index) => `press ${button} ${firstAt + 10 * index}`)

/** Sends `session`, opens the timeline and presses `buttons`, then runs `steps`: their outputs. */
const afterPresses = (
  session: Session.Type,
  buttons: ReadonlyArray<Button>,
  steps: ReadonlyArray<string>
): ReadonlyArray<string> =>
  driver
    .run([`arrive ${wireText(session)}`, 'open', ...pressSteps(buttons), ...steps].join('; '))
    .split('; ')
    .slice(2 + buttons.length)

/** The card after `buttons`: its stop, what is asked and what Select does. */
const viewAfter = (session: Session.Type, buttons: ReadonlyArray<Button>): string | undefined =>
  afterPresses(session, buttons, ['view'])[0]

const twoSets: Session.PlannedExercise = { load: 60, sets: 2, reps: 5 }

/** Two sets each at Squat and Bench Press; at Deadlift the second lifter alone. */
const PAIR: Session.Type = {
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

const ALONE: Session.Type = {
  ...PAIR,
  lifters: [{ name: 'Ruth' }],
  exercises: [
    { exerciseId: 'squat', name: 'Squat', planned: [twoSets] },
    { exerciseId: 'bench-press', name: 'Bench Press', planned: [twoSets] },
  ],
}

const times = (count: number, ...buttons: ReadonlyArray<Button>): ReadonlyArray<Button> =>
  Array.from({ length: count }, () => buttons).flat()

/** Select asks who has the watch on, and gives the first lifter. */
const started: ReadonlyArray<Button> = ['select', 'select']
/** Select starts the set, and ends it with the reps asked for. */
const aSet: ReadonlyArray<Button> = ['select', 'select']

describe('starting the workouts', () => {
  it('should ask two lifters who has the watch on, and start with the answer', () => {
    expect(viewAfter(PAIR, [])).toBe('start | nothing | starts-workouts')
    expect(viewAfter(PAIR, ['select'])).toBe('start | wearer 0 | starts-workouts')
    expect(viewAfter(PAIR, ['select', 'down', 'down'])).toBe('start | wearer 1 | starts-workouts')
    expect(viewAfter(PAIR, ['select', 'down', 'up'])).toBe('start | wearer 0 | starts-workouts')
    expect(afterPresses(PAIR, ['select', 'down', 'select'], ['view', 'wearer-to-offer'])).toEqual([
      'turn 0 0 0 | nothing | starts-set',
      '1',
    ])
  })

  it('should ask no more on Back, starting nothing', () => {
    expect(afterPresses(PAIR, ['select', 'back'], ['view', 'workouts'])).toEqual([
      'start | nothing | starts-workouts',
      expect.stringMatching(/^not-started/),
    ])
  })

  it('should start with another exercise from its heading or any of its sets, asking the same', () => {
    const toBenchPress: ReadonlyArray<Button> = ['hold-down', 'hold-down']

    expect(viewAfter(PAIR, toBenchPress)).toBe('exercise 1 | nothing | starts-workouts')
    expect(viewAfter(PAIR, [...toBenchPress, 'select', 'select'])).toBe(
      'turn 1 0 0 | nothing | starts-set'
    )
    expect(viewAfter(PAIR, [...toBenchPress, 'down', 'down', 'select', 'select'])).toBe(
      'turn 1 0 0 | nothing | starts-set'
    )
  })

  it('should start a lifter alone at one press, the watch on them', () => {
    expect(viewAfter(ALONE, ['select'])).toBe('turn 0 0 0 | nothing | starts-set')
    expect(viewAfter(ALONE, ['hold-down', 'hold-down', 'select'])).toBe(
      'turn 1 0 0 | nothing | starts-set'
    )
    expect(viewAfter(ALONE, ['select', 'hold-up', 'hold-up'])).toBe('start | nothing | nothing')
  })

  it('should have nothing to finish before the start', () => {
    expect(viewAfter(PAIR, times(4, 'hold-down'))).toBe('finish | nothing | nothing')
  })
})

describe('a set', () => {
  it('should be entered at the reps asked for with two presses, the next turn then on the card', () => {
    expect(viewAfter(PAIR, [...started, 'select'])).toBe(
      'turn 0 0 0 | reps-of-started-set 5 | starts-set'
    )
    expect(viewAfter(PAIR, [...started, ...aSet])).toBe('turn 0 1 0 | nothing | starts-set')
    expect(viewAfter(PAIR, [...started, ...aSet, 'up'])).toBe(
      'set 0 0 0 5 | nothing | changes-entry'
    )
  })

  it('should be entered at fewer reps with Down, to 0, and Up back', () => {
    const repsAfter = (...buttons: ReadonlyArray<Button>): string | undefined =>
      viewAfter(PAIR, [...started, 'select', ...buttons, 'select', 'up'])

    expect(repsAfter('down')).toBe('set 0 0 0 4 | nothing | changes-entry')
    expect(repsAfter(...times(8, 'down'))).toBe('set 0 0 0 0 | nothing | changes-entry')
    expect(repsAfter('down', 'down', 'up')).toBe('set 0 0 0 4 | nothing | changes-entry')
    // A press held a little too long is a press.
    expect(repsAfter('hold-down')).toBe('set 0 0 0 4 | nothing | changes-entry')
  })

  it('should be sat out one Up past the full reps, and no further', () => {
    expect(viewAfter(PAIR, [...started, 'select', 'up'])).toBe(
      'turn 0 0 0 | reps-of-started-set other | starts-set'
    )
    expect(viewAfter(PAIR, [...started, 'select', 'up', 'up', 'down'])).toBe(
      'turn 0 0 0 | reps-of-started-set 5 | starts-set'
    )
    expect(viewAfter(PAIR, [...started, 'select', 'up', 'select'])).toBe(
      'turn 0 1 0 | nothing | starts-set'
    )
    expect(viewAfter(PAIR, [...started, 'select', 'up', 'select', 'up'])).toBe(
      'sit-out 0 0 | nothing | changes-entry'
    )
  })

  it('should not have been started once Back is pressed', () => {
    expect(afterPresses(PAIR, [...started, 'select', 'back'], ['view', 'started-set'])).toEqual([
      'turn 0 0 0 | nothing | starts-set',
      'none',
    ])
  })

  it('should still be asked about when the app is opened again', () => {
    const results = afterPresses(
      PAIR,
      [...started, 'select', 'down'],
      ['restart', 'open', 'view', ...pressSteps(['select'], FIRST_PRESS_AT + 90), 'workouts']
    )

    expect(results[2]).toBe('turn 0 0 0 | reps-of-started-set 5 | starts-set')
    // Started at 20 seconds and ended at 90, 80 after the start at 10.
    expect(results.at(-1)).toMatch(/^underway 1800000010 \| 2 1 0 0 0 1 0 80 0 5 70 0 /)
  })
})

describe('a set already entered', () => {
  const twoEntered = [...started, ...aSet, ...aSet]

  it('should be asked its reps from the ones entered, and keep the answer', () => {
    const toRuthsSet = [...started, 'select', 'down', 'select', 'up'] as const

    expect(viewAfter(PAIR, [...toRuthsSet, 'select'])).toBe(
      'set 0 0 0 4 | reps-of-entered-set 4 | changes-entry'
    )
    expect(viewAfter(PAIR, [...toRuthsSet, 'select', 'up', 'select'])).toBe(
      'turn 0 1 0 | nothing | starts-set'
    )
    expect(viewAfter(PAIR, [...toRuthsSet, 'select', 'up', 'select', 'up'])).toBe(
      'set 0 0 0 5 | nothing | changes-entry'
    )
  })

  it('should be taken back one Up past the full reps', () => {
    expect(viewAfter(PAIR, [...twoEntered, 'up', 'up', 'select', 'up'])).toBe(
      'set 0 0 0 5 | reps-of-entered-set other | changes-entry'
    )
    expect(viewAfter(PAIR, [...twoEntered, 'up', 'up', 'select', 'up', 'select'])).toBe(
      'turn 0 0 0 | nothing | starts-set'
    )
  })

  it('should be left as it was on Back, still on the card', () => {
    expect(viewAfter(PAIR, [...twoEntered, 'up', 'select', 'down', 'back'])).toBe(
      'set 0 1 0 5 | nothing | changes-entry'
    )
  })

  it('should only be taken back when it is a sit-out', () => {
    const toSitOut: ReadonlyArray<Button> = [...started, 'select', 'up', 'select', 'up', 'select']

    expect(viewAfter(PAIR, [...toSitOut, 'up', 'down'])).toBe(
      'sit-out 0 0 | take-back-sit-out | changes-entry'
    )
    expect(viewAfter(PAIR, [...toSitOut, 'select'])).toBe('turn 0 0 0 | nothing | starts-set')
  })
})

describe('a stop to come', () => {
  it('should do nothing at a later set of the exercise under way', () => {
    expect(viewAfter(PAIR, [...started, 'down', 'select'])).toBe('turn 0 1 0 | nothing | nothing')
  })

  it('should put another exercise under way from its heading or any of its sets, and bring the one left back after it', () => {
    const toBenchPress: ReadonlyArray<Button> = [...started, ...aSet, 'hold-down']

    expect(viewAfter(PAIR, toBenchPress)).toBe('exercise 1 | nothing | chooses-exercise')
    expect(viewAfter(PAIR, [...toBenchPress, 'select'])).toBe('turn 1 0 0 | nothing | starts-set')
    expect(viewAfter(PAIR, [...toBenchPress, 'down', 'down', 'select'])).toBe(
      'turn 1 0 0 | nothing | starts-set'
    )
    expect(viewAfter(PAIR, [...toBenchPress, 'select', ...times(4, ...aSet)])).toBe(
      'turn 0 1 0 | nothing | starts-set'
    )
  })

  it('should do nothing at the heading of an exercise already begun', () => {
    expect(viewAfter(PAIR, [...started, 'up', 'select'])).toBe('exercise 0 | nothing | nothing')
  })
})

describe('the start, once under way', () => {
  it('should ask again who has the watch on, from who has, and change it from then on', () => {
    const toStart: ReadonlyArray<Button> = [...started, ...aSet, 'hold-up', 'hold-up']

    expect(viewAfter(PAIR, [...toStart, 'select'])).toBe('start | wearer 0 | changes-wearer')
    expect(
      afterPresses(PAIR, [...toStart, 'select', 'down', 'select'], ['view', 'wearer-to-offer'])
    ).toEqual(['turn 0 1 0 | nothing | starts-set', '1'])
  })
})

describe('finishing', () => {
  it('should ask once, and Back keep lifting', () => {
    const toFinish: ReadonlyArray<Button> = [...started, ...aSet, ...times(3, 'hold-down')]

    expect(viewAfter(PAIR, [...toFinish, 'select'])).toBe('finish | finish | finishes')
    expect(
      afterPresses(PAIR, [...toFinish, 'select', 'back', 'back'], ['view', 'workouts'])
    ).toEqual(['turn 0 1 0 | nothing | starts-set', expect.stringMatching(/^underway/)])
    expect(afterPresses(PAIR, [...toFinish, 'select', 'select'], ['workouts'])).toEqual([
      expect.stringMatching(/^finished/),
    ])
  })

  it('should be where the timeline rests once every set is entered', () => {
    expect(viewAfter(PAIR, [...started, ...times(10, ...aSet)])).toBe('finish | nothing | finishes')
  })
})

describe('moving along the timeline', () => {
  it('should go a stop at a time, and stay at the ends', () => {
    expect(viewAfter(PAIR, ['up'])).toBe('start | nothing | starts-workouts')
    expect(viewAfter(PAIR, ['down', 'down', 'down', 'up'])).toBe(
      'turn 0 0 0 | nothing | starts-workouts'
    )
    expect(viewAfter(PAIR, times(40, 'down'))).toBe('finish | nothing | nothing')
  })

  it('should jump, held, to the next heading, now, the start or the finish', () => {
    const cards = (button: Button, from: ReadonlyArray<Button>): ReadonlyArray<string> =>
      [1, 2, 3, 4, 5].map((count) => {
        const view = viewAfter(PAIR, [...started, ...aSet, ...from, ...times(count, button)])
        return view?.split(' | ')[0] ?? ''
      })

    expect(cards('hold-down', [])).toEqual([
      'exercise 1',
      'exercise 2',
      'finish',
      'finish',
      'finish',
    ])
    expect(cards('hold-up', times(3, 'hold-down'))).toEqual([
      'exercise 2',
      'exercise 1',
      'turn 0 1 0',
      'exercise 0',
      'start',
    ])
  })

  it('should return to now on Back, and leave the app from there', () => {
    const steps = pressSteps([...started, 'down', 'down', 'back', 'back'])

    const results = driver
      .run([`arrive ${wireText(PAIR)}`, 'open', ...steps, 'view'].join('; '))
      .split('; ')

    expect(results.slice(4)).toEqual([
      'stay',
      'stay',
      'stay',
      'leave',
      'turn 0 0 0 | nothing | starts-set',
    ])
  })
})

describe('any presses', () => {
  const buttonsArbitrary = fc.array(
    fc.oneof(
      { weight: 8, arbitrary: fc.constant<Button>('select') },
      { weight: 3, arbitrary: fc.constantFrom<Button>('up', 'down') },
      { weight: 1, arbitrary: fc.constantFrom<Button>('back', 'hold-up', 'hold-down') }
    ),
    { maxLength: 60 }
  )

  it('should show, opened again after a restart, the stop that is now and the set under way', () => {
    fc.assert(
      fc.property(sessionArbitrary, buttonsArbitrary, (session, buttons) => {
        const results = afterPresses(session, buttons, [
          // A start cancelled by the last press is confirmed a moment after.
          `confirm-cancel ${FIRST_PRESS_AT + 10 * buttons.length}`,
          'open',
          'view',
          'started-set',
          'workouts',
          'restart',
          'open',
          'view',
          'started-set',
          'workouts',
        ])

        const [, , view = '', startedSet, workouts] = results
        expect(results.slice(7)).toEqual([view, startedSet, workouts])
        expect(view.includes('reps-of-started-set')).toBe(startedSet !== 'none')
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })

  it('should enter every set in the order of the turns with two quick presses each', () => {
    fc.assert(
      fc.property(sessionArbitrary, (session) => {
        const sets = session.exercises
          .flatMap(({ planned }) => planned)
          .reduce((count, planned) => count + (planned?.sets ?? 0), 0)
        const start: ReadonlyArray<Button> =
          session.lifters.length === 1 ? ['select'] : ['select', 'select']

        expect(viewAfter(session, [...start, ...times(sets - 1, ...aSet)])).toMatch(
          / \| nothing \| starts-set$/
        )
        expect(viewAfter(session, [...start, ...times(sets, ...aSet)])).toBe(
          'finish | nothing | finishes'
        )
      }),
      { numRuns: numRunsFor({ base: 25 }) }
    )
  })
})
