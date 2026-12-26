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

/** A press, or `wait`: a second without one, after which nothing ignores Select. */
type Button = 'select' | 'up' | 'down' | 'back' | 'hold-up' | 'hold-down' | 'wait'

/** How long passes after each press of a fast run, as on the emulator. */
const FAST_PRESS_MS = 150

/** When the first press is made, in seconds since the epoch; each after it is 10 seconds later. */
const FIRST_PRESS_AT = 1_800_000_000

const pressSteps = (
  buttons: ReadonlyArray<Button>,
  firstAt = FIRST_PRESS_AT
): ReadonlyArray<string> =>
  buttons.map((button, index) =>
    button === 'wait' ? 'pass 1000' : `press ${button} ${firstAt + 10 * index}`
  )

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

/** `presses` of Select, `apartMs` apart. */
const selectSteps = (presses: number, apartMs: number): ReadonlyArray<string> =>
  Array.from({ length: presses }, (_, index) => [
    `press select ${FIRST_PRESS_AT + 1000 + index}`,
    `pass ${apartMs}`,
  ]).flat()

const times = (count: number, ...buttons: ReadonlyArray<Button>): ReadonlyArray<Button> =>
  Array.from({ length: count }, () => buttons).flat()

/** Select asks who has the watch on, Up chooses the first lifter and Select starts. */
const started: ReadonlyArray<Button> = ['select', 'up', 'select']
/** Select starts the set, and ends it with the reps asked for. */
const aSet: ReadonlyArray<Button> = ['select', 'select']

describe('starting the workouts', () => {
  it('should ask two lifters who has the watch on, and start with the answer', () => {
    expect(viewAfter(PAIR, [])).toBe('start | nothing | starts-workouts')
    expect(viewAfter(PAIR, ['select'])).toBe('start | wearer nobody | starts-workouts')
    expect(viewAfter(PAIR, ['select', 'down', 'down'])).toBe('start | wearer 1 | starts-workouts')
    expect(viewAfter(PAIR, ['select', 'down', 'up'])).toBe('start | wearer 0 | starts-workouts')
    expect(afterPresses(PAIR, ['select', 'down', 'select'], ['view', 'wearer-to-offer'])).toEqual([
      'turn 0 0 0 | nothing | starts-set',
      '1',
    ])
  })

  it('should start nothing on Select while nobody is chosen, however often', () => {
    expect(viewAfter(PAIR, times(6, 'select'))).toBe('start | wearer nobody | starts-workouts')
    expect(viewAfter(PAIR, ['select', 'wait', 'select'])).toBe(
      'start | wearer nobody | starts-workouts'
    )
  })

  it('should offer the last wearer by name, and take Select for them only once a second has passed, or once they are chosen', () => {
    /** Workouts started with the watch on Chloe and finished with no set entered, then the presses. */
    const viewNextTime = (buttons: ReadonlyArray<Button>): string | undefined =>
      afterPresses(
        PAIR,
        ['select', 'down', 'select', ...times(3, 'hold-down'), 'select', 'wait', 'select'],
        [...pressSteps(buttons, FIRST_PRESS_AT + 600), 'view']
      ).at(-1)

    expect(viewNextTime(times(20, 'select'))).toBe('start | wearer 1 | starts-workouts')
    expect(viewNextTime(['select', 'wait', 'select'])).toBe('turn 0 0 0 | nothing | starts-set')
    expect(viewNextTime(['select', 'down', 'select'])).toBe('turn 0 0 0 | nothing | starts-set')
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
    expect(viewAfter(PAIR, [...toBenchPress, 'select', 'up', 'select'])).toBe(
      'turn 1 0 0 | nothing | starts-set'
    )
    expect(viewAfter(PAIR, [...toBenchPress, 'down', 'down', 'select', 'up', 'select'])).toBe(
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
  it('should never lose a press of an unbroken run, however fast', () => {
    for (const apartMs of [1, FAST_PRESS_MS, 999]) {
      const views = Array.from({ length: 10 }, (_, sets) =>
        afterPresses(PAIR, started, [...selectSteps(2 * sets, apartMs), 'view']).at(-1)
      )

      expect(views.map((view) => view?.split(' | ')[0])).toEqual([
        'turn 0 0 0',
        'turn 0 1 0',
        'turn 0 0 1',
        'turn 0 1 1',
        'turn 1 0 0',
        'turn 1 1 0',
        'turn 1 0 1',
        'turn 1 1 1',
        'turn 2 1 0',
        'turn 2 1 1',
      ])
    }
  })

  it.each([
    ['Down held a little too long for one fewer', ['hold-down'] as const],
    ['six quick Downs', times(6, 'down')],
  ])('should not be sat out by a Select close behind %s', (_, downs) => {
    const asked = [...started, 'select', ...downs] as const
    const sittingOut = 'turn 0 0 0 | reps-of-started-set other | starts-set'

    expect(viewAfter(PAIR, [...asked, 'select', 'select'])).toBe(sittingOut)
    expect(viewAfter(PAIR, [...asked, 'wait', 'select'])).toBe('turn 0 1 0 | nothing | starts-set')
    // Back among the reps nothing is in the way.
    expect(viewAfter(PAIR, [...asked, 'up', 'select'])).toBe('turn 0 1 0 | nothing | starts-set')
  })

  it('should take a Select straight after Down to 0', () => {
    expect(viewAfter(PAIR, [...started, 'select', ...times(5, 'down'), 'select', 'up'])).toBe(
      'set 0 0 0 0 | nothing | changes-entry'
    )
  })

  it('should be entered at the reps asked for with two presses, the next turn then on the card', () => {
    expect(viewAfter(PAIR, [...started, 'select'])).toBe(
      'turn 0 0 0 | reps-of-started-set 5 | starts-set'
    )
    expect(viewAfter(PAIR, [...started, ...aSet])).toBe('turn 0 1 0 | nothing | starts-set')
    expect(viewAfter(PAIR, [...started, ...aSet, 'up'])).toBe(
      'set 0 0 0 5 | nothing | changes-entry'
    )
  })

  it('should be entered at fewer reps with Down, to 0, and at more than asked for with Up', () => {
    const repsAfter = (...buttons: ReadonlyArray<Button>): string | undefined =>
      viewAfter(PAIR, [...started, 'select', ...buttons, 'select', 'up'])

    expect(repsAfter('down')).toBe('set 0 0 0 4 | nothing | changes-entry')
    expect(repsAfter(...times(5, 'down'))).toBe('set 0 0 0 0 | nothing | changes-entry')
    expect(repsAfter('up')).toBe('set 0 0 0 6 | nothing | changes-entry')
    expect(repsAfter(...times(3, 'up'))).toBe('set 0 0 0 8 | nothing | changes-entry')
    expect(repsAfter(...times(120, 'up'))).toBe('set 0 0 0 99 | nothing | changes-entry')
    expect(repsAfter('down', 'down', 'up')).toBe('set 0 0 0 4 | nothing | changes-entry')
    // A press held a little too long is a press.
    expect(repsAfter('hold-up')).toBe('set 0 0 0 6 | nothing | changes-entry')
  })

  it('should be sat out one Down below 0, and no further', () => {
    const belowZero = times(6, 'down')

    expect(viewAfter(PAIR, [...started, 'select', ...belowZero])).toBe(
      'turn 0 0 0 | reps-of-started-set other | starts-set'
    )
    expect(viewAfter(PAIR, [...started, 'select', ...belowZero, 'down', 'up'])).toBe(
      'turn 0 0 0 | reps-of-started-set 0 | starts-set'
    )
    expect(viewAfter(PAIR, [...started, 'select', ...belowZero, 'wait', 'select'])).toBe(
      'turn 0 1 0 | nothing | starts-set'
    )
    expect(viewAfter(PAIR, [...started, 'select', ...belowZero, 'wait', 'select', 'up'])).toBe(
      'sit-out 0 0 | nothing | changes-entry'
    )
  })

  it('should go straight to sitting out with Down held, and back to the reps asked for with Up held', () => {
    expect(viewAfter(PAIR, [...started, 'select', 'hold-down'])).toBe(
      'turn 0 0 0 | reps-of-started-set other | starts-set'
    )
    expect(viewAfter(PAIR, [...started, 'select', 'up', 'hold-down', 'hold-down', 'hold-up'])).toBe(
      'turn 0 0 0 | reps-of-started-set 5 | starts-set'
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
    // Started at 30 seconds and ended at 90, 70 after the start at 20.
    expect(results.at(-1)).toMatch(/^underway 1800000020 \| 2 1 0 0 0 1 0 70 0 5 60 0 /)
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

  it('should be taken back one Down below 0, which holding Down reaches at once', () => {
    const asked = [...twoEntered, 'up', 'up', 'select'] as const

    expect(viewAfter(PAIR, [...asked, ...times(6, 'down')])).toBe(
      'set 0 0 0 5 | reps-of-entered-set other | changes-entry'
    )
    expect(viewAfter(PAIR, [...asked, 'hold-down'])).toBe(
      'set 0 0 0 5 | reps-of-entered-set other | changes-entry'
    )
    expect(viewAfter(PAIR, [...asked, 'hold-down', 'wait', 'select'])).toBe(
      'turn 0 0 0 | nothing | starts-set'
    )
  })

  it('should not be taken back by a Select close behind a held Down or six quick ones', () => {
    const asked = [...twoEntered, 'up', 'up', 'select'] as const

    for (const downs of [['hold-down'] as const, times(6, 'down')]) {
      expect(viewAfter(PAIR, [...asked, ...downs, 'select', 'select'])).toBe(
        'set 0 0 0 5 | reps-of-entered-set other | changes-entry'
      )
    }
  })

  it('should be changed to more reps than asked for, and Up held return to the ones entered', () => {
    const toSetOfSeven = [...started, 'select', 'up', 'up', 'select', 'up', 'select'] as const

    expect(viewAfter(PAIR, toSetOfSeven)).toBe(
      'set 0 0 0 7 | reps-of-entered-set 7 | changes-entry'
    )
    expect(viewAfter(PAIR, [...toSetOfSeven, 'up', 'select', 'up'])).toBe(
      'set 0 0 0 8 | nothing | changes-entry'
    )
    expect(viewAfter(PAIR, [...toSetOfSeven, 'hold-down', 'hold-up'])).toBe(
      'set 0 0 0 7 | reps-of-entered-set 7 | changes-entry'
    )
  })

  it('should be left as it was on Back, still on the card', () => {
    expect(viewAfter(PAIR, [...twoEntered, 'up', 'select', 'down', 'back'])).toBe(
      'set 0 1 0 5 | nothing | changes-entry'
    )
  })

  it('should only be taken back when it is a sit-out', () => {
    const toSitOut: ReadonlyArray<Button> = [
      ...started,
      'select',
      'hold-down',
      'wait',
      'select',
      'up',
      'select',
    ]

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
      afterPresses(PAIR, [...toStart, 'select', 'select'], ['view', 'wearer-to-offer'])
    ).toEqual(['start | wearer 0 | changes-wearer', '0'])
    expect(
      afterPresses(PAIR, [...toStart, 'select', 'down', 'select'], ['view', 'wearer-to-offer'])
    ).toEqual(['turn 0 1 0 | nothing | starts-set', '1'])
  })
})

describe('finishing', () => {
  it('should take more than fast presses after the last set, however many there are', () => {
    const everySet = [...started, ...times(10, ...aSet)]
    const underwayAfter = (...more: ReadonlyArray<Button>): ReadonlyArray<string> =>
      afterPresses(PAIR, [...everySet, ...more], ['view', 'workouts'])

    expect(underwayAfter(...times(2, 'select'))).toEqual([
      'finish | nothing | finishes',
      expect.stringMatching(/^underway/),
    ])
    expect(underwayAfter(...times(6, 'select'))).toEqual([
      'finish | nothing | finishes',
      expect.stringMatching(/^underway/),
    ])
    expect(underwayAfter('wait', 'select', 'wait', 'select')[1]).toMatch(/^finished/)
  })

  it.each([FAST_PRESS_MS, 400, 999])(
    'should be reached and not asked about by an unbroken run of any length, %i ms apart',
    (apartMs) => {
      // Two presses for each of the 10 sets, then 40 more.
      const run = selectSteps(20 + 40, apartMs)

      expect(afterPresses(PAIR, started, [...run, 'view', 'workouts']).slice(-2)).toEqual([
        'finish | nothing | finishes',
        expect.stringMatching(/^underway/),
      ])
    }
  )

  it('should be asked about, and no more, by a run that goes on over the question', () => {
    const toQuestion: ReadonlyArray<Button> = [...started, ...times(10, ...aSet), 'wait', 'select']

    expect(
      afterPresses(PAIR, toQuestion, [...selectSteps(40, FAST_PRESS_MS), 'view', 'workouts']).slice(
        -2
      )
    ).toEqual(['finish | finish | finishes', expect.stringMatching(/^underway/)])
  })

  it('should ignore a second press on the question with sets left too', () => {
    const toFinish: ReadonlyArray<Button> = [...started, ...aSet, ...times(3, 'hold-down')]

    expect(afterPresses(PAIR, [...toFinish, 'select', 'select'], ['view', 'workouts'])).toEqual([
      'finish | finish | finishes',
      expect.stringMatching(/^underway/),
    ])
  })

  it('should ask once, and Back keep lifting', () => {
    const toFinish: ReadonlyArray<Button> = [...started, ...aSet, ...times(3, 'hold-down')]

    expect(viewAfter(PAIR, [...toFinish, 'select'])).toBe('finish | finish | finishes')
    expect(
      afterPresses(PAIR, [...toFinish, 'select', 'back', 'back'], ['view', 'workouts'])
    ).toEqual(['turn 0 1 0 | nothing | starts-set', expect.stringMatching(/^underway/)])
    expect(afterPresses(PAIR, [...toFinish, 'select', 'wait', 'select'], ['workouts'])).toEqual([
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

    expect(results.slice(5)).toEqual([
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
        const start: ReadonlyArray<Button> = session.lifters.length === 1 ? ['select'] : started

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
