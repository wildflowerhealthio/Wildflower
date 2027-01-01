import { type HostCDriver, numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import type { Session } from '@wildflowerhealthio/watch-lifts-core-js/pkjs'
import * as fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'

import {
  aFirstSet,
  ALONE,
  arrived,
  aSet,
  buildLogDriver,
  type Button,
  buttonsArbitrary,
  everySet,
  FIRST_PRESS_AT,
  NEW_SESSION,
  PAIR,
  pressedSteps,
  pressSteps,
  selectSteps,
  started,
  startedAndPressedArbitrary,
  times,
  twoSets,
  wearerSaid,
} from './log-driver.ts'
import { sessionArbitrary, wireText } from './session-arbitrary.ts'

let driver: HostCDriver

beforeAll(() => {
  driver = buildLogDriver('watch-lifts-log-view')
})

afterAll(() => {
  driver.dispose()
})

const run = (steps: ReadonlyArray<string>): ReadonlyArray<string> =>
  driver.run(steps.join('; ')).split('; ')

/** Presses `buttons` in the log of `session`, then runs `steps`: their outputs. */
const afterPresses = (
  session: Session.Type,
  buttons: ReadonlyArray<Button>,
  steps: ReadonlyArray<string>
): ReadonlyArray<string> => run([...pressedSteps(session, buttons), ...steps]).slice(-steps.length)

/** Where the lifters are after `buttons`: the end of the log, the stop, what is changed there and what Select does. */
const viewAfter = (session: Session.Type, buttons: ReadonlyArray<Button>): string | undefined =>
  afterPresses(session, buttons, ['view'])[0]

/** How long passes after each press of a fast run, as on the emulator. */
const FAST_PRESS_MS = 150

const cardOf = (lifter: number): string => `offers-set | set-of ${lifter} | nothing | starts`

const warmUpCardOf = (lifter: number): string =>
  `offers-set | warm-up-of ${lifter} | nothing | starts`

/** The phase the `workouts` step prints first. */
const phaseOf = (workouts: string | undefined): string | undefined => workouts?.split(' ')[0]

const PLAN = 'shows-plan | start | nothing | starts'

describe('the start', () => {
  it('should wait for a plan, which Select does nothing about and Back leaves', () => {
    expect(
      run(['open', 'press select 1', 'press up 2', 'press down 3', 'view', 'press back 4'])
    ).toEqual([
      'opened',
      'stay',
      'stay',
      'stay',
      'waits-for-plan | end | nothing | nothing',
      'leave',
    ])
  })

  it('should show a pair the plan, then ask who has the watch on, and start the workouts with the answer', () => {
    expect(viewAfter(PAIR, [])).toBe(PLAN)
    expect(afterPresses(PAIR, ['select'], ['view', 'workouts'])).toEqual([
      'asks-wearer | end | nothing | nothing',
      expect.stringMatching(/^not-started/),
    ])
    expect(
      afterPresses(
        PAIR,
        ['select', 'down', 'down', 'select'],
        ['view', 'workouts', 'wearer-to-offer']
      )
    ).toEqual([
      'asks-exercise | exercise 0 | nothing | answers',
      expect.stringMatching(/^underway/),
      '1',
    ])
  })

  it('should have nobody the wearer while no lifter is remembered, until Down goes to the first', () => {
    const stops = (...buttons: ReadonlyArray<Button>): string | undefined =>
      viewAfter(PAIR, ['select', ...buttons])

    expect(stops('wait', 'select', 'wait', 'select')).toBe('asks-wearer | end | nothing | nothing')
    expect(stops('down')).toBe('asks-wearer | wearer 0 | nothing | answers')
    expect(stops('down', 'down', 'down')).toBe('asks-wearer | wearer 1 | nothing | answers')
    expect(stops('down', 'down', 'up')).toBe('asks-wearer | wearer 0 | nothing | answers')
    expect(stops('down', 'up')).toBe('asks-wearer | end | nothing | nothing')
    // Back up through the log, and to nobody again.
    expect(stops('up')).toBe('asks-wearer | plan | nothing | nothing')
    expect(stops('up', 'down')).toBe('asks-wearer | end | nothing | nothing')
    expect(stops('down', 'up', 'up', 'back')).toBe('asks-wearer | end | nothing | nothing')
  })

  describe('with a wearer remembered', () => {
    const swapped: Session.Type = { ...NEW_SESSION, lifters: PAIR.lifters.toReversed() }
    /** `PAIR`'s first lifter had the watch on, and is `swapped`'s second. */
    const remembered = [
      ...pressedSteps(PAIR, wearerSaid),
      // Nothing entered: nothing to keep.
      'finish',
      `arrive ${wireText(swapped)}`,
      'open',
    ]
    const after = (
      buttons: ReadonlyArray<Button>,
      steps: ReadonlyArray<string>
    ): ReadonlyArray<string> =>
      run([...remembered, ...pressSteps(buttons, FIRST_PRESS_AT + 600), ...steps]).slice(
        -steps.length
      )

    it('should offer them by name, passing over a run of Selects', () => {
      const results = after(['select'], [...selectSteps(40, FAST_PRESS_MS), 'view', 'workouts'])

      expect(results.slice(-2)).toEqual([
        'asks-wearer | wearer 1 | nothing | answers',
        expect.stringMatching(/^not-started/),
      ])
    })

    it.each([
      ['Back', ['up', 'up', 'back'] as const],
      ['Down', ['up', 'up', 'down'] as const],
      ['Down held', ['up', 'up', 'hold-down'] as const],
    ])(
      'should offer them again on the way back from the plan with %s, as guarded',
      (_, buttons) => {
        const results = after(
          ['select', 'wait', ...buttons],
          [
            'view',
            'ignoring',
            ...selectSteps(3, FAST_PRESS_MS),
            'view',
            'pass 1000',
            'press select 1',
            'view',
          ]
        )

        expect([results[0], results[1], results.at(-4)]).toEqual([
          'asks-wearer | wearer 1 | nothing | answers',
          'yes',
          'asks-wearer | wearer 1 | nothing | answers',
        ])
        expect(results.at(-1)).toBe('asks-exercise | exercise 0 | nothing | answers')
      }
    )
  })

  it('should go back to the plan on Back, starting nothing', () => {
    expect(afterPresses(PAIR, ['select', 'down', 'back'], ['view', 'workouts'])).toEqual([
      PLAN,
      expect.stringMatching(/^not-started/),
    ])
  })

  it('should start a lifter alone at Start, the watch on them', () => {
    expect(afterPresses(ALONE, ['select'], ['view', 'workouts', 'log'])).toEqual([
      'asks-exercise | exercise 0 | nothing | answers',
      expect.stringMatching(/^underway/),
      'plan | asks-exercise | exercise 0, exercise 1',
    ])
  })

  it('should have a plan of more exercises than fit read an exercise at a time before Start is reached', () => {
    const six: Session.Type = {
      ...PAIR,
      exercises: Array.from({ length: 6 }, (_, exercise) => ({
        exerciseId: String(exercise),
        name: String(exercise),
        planned: [twoSets, twoSets],
      })),
    }

    expect([0, 1, 2, 3, 4].map((downs) => viewAfter(six, times(downs, 'down')))).toEqual([
      'shows-plan | end | nothing | nothing',
      'shows-plan | end from 1 | nothing | nothing',
      'shows-plan | end from 2 | nothing | nothing',
      PLAN,
      PLAN,
    ])
    expect(viewAfter(six, times(20, 'select'))).toBe('shows-plan | end | nothing | nothing')
    // From the log, the same plan is read again.
    const inLog = (ups: number): string | undefined =>
      viewAfter(six, [...times(3, 'down'), ...wearerSaid, ...times(ups, 'up')])
    expect([2, 3, 4, 5, 6].map(inLog)).toEqual([
      'asks-exercise | plan from 3 | nothing | nothing',
      'asks-exercise | plan from 2 | nothing | nothing',
      'asks-exercise | plan from 1 | nothing | nothing',
      'asks-exercise | plan | nothing | nothing',
      'asks-exercise | plan | nothing | nothing',
    ])
  })
})

describe('a set', () => {
  it('should be entered at the reps asked for with two presses, the other lifter then on the card of their warm-up', () => {
    expect(viewAfter(PAIR, started)).toBe(cardOf(0))
    expect(viewAfter(PAIR, [...started, 'select'])).toBe('set-under-way | end | reps 5 | answers')
    expect(viewAfter(PAIR, [...started, ...aSet])).toBe(warmUpCardOf(1))
    expect(viewAfter(PAIR, [...started, ...aSet, 'up'])).toBe(
      'offers-set | set 0 0 0 5 | nothing | changes'
    )
  })

  it("should be the other lifter's when they are chosen, first or out of turn", () => {
    expect(
      afterPresses(PAIR, [...started, 'down', 'down', 'select'], ['view', 'started-set'])
    ).toEqual(['set-under-way | end | reps 5 | answers', expect.stringMatching(/^0 1 0 /)])
    // The second lifter first: they go first again on the tie.
    expect(viewAfter(PAIR, [...started, 'down', 'down', ...aSet, ...aFirstSet])).toBe(cardOf(1))
    // The first lifter twice running.
    expect(
      afterPresses(PAIR, [...started, ...aSet, 'down', 'down', ...aSet], ['view', 'log'])
    ).toEqual([
      warmUpCardOf(1),
      expect.stringContaining(
        'set 0 0 0 5, set 0 0 1 5 | offers-set | warm-up-of 1, set-of 1, exercise 1'
      ),
    ])
  })

  it('should never lose a press of an unbroken run, however fast', () => {
    // A press for the exercise, then for each set one Down past a warm-up
    // offered and two Selects, and one for each next exercise.
    const buttons = everySet.slice(wearerSaid.length)
    const views = (apartMs: number): ReadonlyArray<string | undefined> =>
      Array.from({ length: buttons.length + 1 }, (_, presses) =>
        run([
          ...pressedSteps(PAIR, wearerSaid),
          ...buttons
            .slice(0, presses)
            .flatMap((button, index) => [
              `press ${button} ${FIRST_PRESS_AT + 1000 + index}`,
              `pass ${apartMs}`,
            ]),
          'view',
        ])
          .at(-1)
          ?.split(' | ')
          .slice(0, 2)
          .join(' ')
      )

    const setUnderWay = 'set-under-way end'
    const setsOf = (...lifters: ReadonlyArray<number>): ReadonlyArray<string> =>
      lifters.flatMap((lifter) => [`offers-set set-of ${lifter}`, setUnderWay])
    const firstSetsOf = (...lifters: ReadonlyArray<number>): ReadonlyArray<string> =>
      lifters.flatMap((lifter) => [`offers-set warm-up-of ${lifter}`, ...setsOf(lifter)])
    for (const apartMs of [1, FAST_PRESS_MS, 999]) {
      expect(views(apartMs)).toEqual([
        'asks-exercise exercise 0',
        'offers-set warm-up-of 0',
        ...setsOf(0),
        ...firstSetsOf(1),
        ...setsOf(0, 1),
        'asks-exercise exercise 1',
        ...firstSetsOf(0, 1),
        ...setsOf(0, 1),
        'asks-exercise exercise 2',
        ...firstSetsOf(1),
        ...setsOf(1),
        'all-done finish',
      ])
    }
  })

  it.each([
    ['Down held a little too long for one fewer', ['hold-down'] as const],
    ['six quick Downs', times(6, 'down')],
  ])('should not be sat out by a Select close behind %s', (_, downs) => {
    const asked = [...started, 'select', ...downs] as const

    expect(viewAfter(PAIR, [...asked, 'select', 'select'])).toBe(
      'set-under-way | end | reps other | answers'
    )
    expect(viewAfter(PAIR, [...asked, 'wait', 'select', 'up'])).toBe(
      'offers-set | sit-out 0 0 | nothing | changes'
    )
    // Back among the reps nothing is in the way.
    expect(viewAfter(PAIR, [...asked, 'up', 'select', 'up'])).toBe(
      'offers-set | set 0 0 0 0 | nothing | changes'
    )
  })

  it('should be entered at fewer reps with Down, to 0, and at more than asked for with Up', () => {
    const repsAfter = (...buttons: ReadonlyArray<Button>): string | undefined =>
      viewAfter(PAIR, [...started, 'select', ...buttons, 'select', 'up'])?.split(' | ')[1]

    expect(repsAfter('down')).toBe('set 0 0 0 4')
    expect(repsAfter(...times(5, 'down'))).toBe('set 0 0 0 0')
    expect(repsAfter(...times(3, 'up'))).toBe('set 0 0 0 8')
    expect(repsAfter(...times(120, 'up'))).toBe('set 0 0 0 99')
    expect(repsAfter('down', 'down', 'up')).toBe('set 0 0 0 4')
    // A press held a little too long is a press.
    expect(repsAfter('hold-up')).toBe('set 0 0 0 6')
    expect(repsAfter('up', 'hold-down', 'hold-down', 'hold-up')).toBe('set 0 0 0 5')
  })

  it('should not have been started once Back is pressed', () => {
    expect(afterPresses(PAIR, [...started, 'select', 'back'], ['view', 'started-set'])).toEqual([
      warmUpCardOf(0),
      'none',
    ])
  })

  it('should still be under way when the app is opened again, whoever it is of', () => {
    const results = afterPresses(
      PAIR,
      [...started, 'down', 'down', 'select', 'down'],
      ['restart', 'open', 'view', ...pressSteps(['select'], FIRST_PRESS_AT + 120), 'workouts']
    )

    expect(results[2]).toBe('set-under-way | end | reps 5 | answers')
    // The second lifter's, from 70 seconds to 120, 100 after the start at 20.
    expect(results.at(-1)).toMatch(/^underway 1800000020 \| 3 0 .* \| 3 1 0 0 0 0 1 100 0 5 50 0 /)
  })
})

describe('a warm-up', () => {
  const warmUpUnderWay = 'warm-up-under-way | end | nothing | answers'

  it('should be where the lifters arrive at an exercise, its lifter’s first set one Down away', () => {
    expect(viewAfter(PAIR, arrived)).toBe(warmUpCardOf(0))
    expect(viewAfter(PAIR, [...arrived, 'down'])).toBe(cardOf(0))
  })

  it('should be started by Select, and not ended by a Select close behind', () => {
    expect(afterPresses(PAIR, [...arrived, 'select'], ['view', 'started-set', 'ignoring'])).toEqual(
      [warmUpUnderWay, expect.stringMatching(/^0 0 0 \d+ warm-up$/), 'yes']
    )
    for (const selects of [1, 2, 40]) {
      expect(
        afterPresses(
          PAIR,
          [...arrived, 'select'],
          [...selectSteps(selects, FAST_PRESS_MS), 'view']
        ).at(-1)
      ).toBe(warmUpUnderWay)
    }
  })

  it('should have Up and Down do nothing, Back cancel its start, and Select end it a second after', () => {
    expect(viewAfter(PAIR, [...arrived, 'select', 'up', 'down', 'hold-down'])).toBe(warmUpUnderWay)
    expect(afterPresses(PAIR, [...arrived, 'select', 'back'], ['view', 'started-set'])).toEqual([
      warmUpCardOf(0),
      'none',
    ])
    expect(afterPresses(PAIR, [...arrived, 'select', 'wait', 'select'], ['view', 'log'])).toEqual([
      warmUpCardOf(1),
      expect.stringMatching(
        /^cancel-workout, plan, wearer, exercise 0, warm-up 0 0 \| offers-set who-goes-first \| warm-up-of 1, set-of 1, set-of 0,/
      ),
    ])
  })

  it('should be a line that only asks to be taken back, and passes over a Select close behind', () => {
    const warmedUp: ReadonlyArray<Button> = [...arrived, 'select', 'wait', 'select']
    const asked: ReadonlyArray<Button> = [...warmedUp, 'up', 'select']

    expect(viewAfter(PAIR, [...warmedUp, 'up'])).toBe(
      'offers-set | warm-up 0 0 | nothing | changes'
    )
    expect(viewAfter(PAIR, [...asked, 'up', 'down'])).toBe(
      'offers-set | warm-up 0 0 | take-back | answers'
    )
    expect(viewAfter(PAIR, [...asked, 'select'])).toBe(
      'offers-set | warm-up 0 0 | take-back | answers'
    )
    expect(afterPresses(PAIR, [...asked, 'wait', 'select'], ['view', 'log'])).toEqual([
      warmUpCardOf(0),
      expect.stringMatching(/^cancel-workout, plan, wearer, exercise 0 \|/),
    ])
    expect(viewAfter(PAIR, [...asked, 'back'])).toBe('offers-set | warm-up 0 0 | nothing | changes')
  })

  it('should still be under way when the app is opened again, passing over a Select close behind', () => {
    const results = afterPresses(
      PAIR,
      [...arrived, 'select'],
      ['restart', 'open', 'view', 'ignoring', 'pass 1000', 'ignoring']
    )

    expect(results.slice(2)).toEqual([warmUpUnderWay, 'yes', 'passed', 'no'])
  })
})

describe('an exercise', () => {
  it('should be switched to under the sets, and the one left be there to go back to', () => {
    const switched: ReadonlyArray<Button> = [...started, ...aSet, ...times(3, 'down'), 'select']

    expect(afterPresses(PAIR, switched, ['view', 'log'])).toEqual([
      warmUpCardOf(0),
      'cancel-workout, plan, wearer, exercise 0, set 0 0 0 5, exercise 1 | offers-set who-goes-first | warm-up-of 0, set-of 0, warm-up-of 1, set-of 1, exercise 0, exercise 2, finish-early',
    ])
    // Switched again with nothing entered, the heading is only the one under way.
    expect(afterPresses(PAIR, [...switched, ...times(5, 'down'), 'select'], ['log'])[0]).toMatch(
      /^cancel-workout, plan, wearer, exercise 0, set 0 0 0 5, exercise 2 \|/
    )
  })

  it('should be asked for once one is done', () => {
    expect(viewAfter(PAIR, [...started, ...aSet, ...aFirstSet, ...aSet, ...aSet])).toBe(
      'asks-exercise | exercise 1 | nothing | answers'
    )
  })
})

describe('back in the log', () => {
  const twoEntered = [...started, ...aSet, ...aFirstSet]

  it('should have the reps of a set changed from the ones entered', () => {
    const toSalksSet = [...started, 'select', 'down', 'select', 'up', 'select'] as const

    expect(viewAfter(PAIR, toSalksSet)).toBe('offers-set | set 0 0 0 4 | reps 4 | answers')
    expect(viewAfter(PAIR, [...toSalksSet, 'up', 'select'])).toBe(warmUpCardOf(1))
    expect(viewAfter(PAIR, [...toSalksSet, 'up', 'up', 'up', 'select', 'up'])).toBe(
      'offers-set | set 0 0 0 7 | nothing | changes'
    )
    expect(viewAfter(PAIR, [...toSalksSet, 'hold-down', 'hold-up'])).toBe(
      'offers-set | set 0 0 0 4 | reps 4 | answers'
    )
    expect(viewAfter(PAIR, [...toSalksSet, 'down', 'back'])).toBe(
      'offers-set | set 0 0 0 4 | nothing | changes'
    )
  })

  it('should have a set taken back one Down below 0, and not by a Select close behind', () => {
    const asked = [...twoEntered, 'up', 'up', 'select'] as const

    for (const downs of [['hold-down'] as const, times(6, 'down')]) {
      expect(viewAfter(PAIR, [...asked, ...downs, 'select', 'select'])).toBe(
        'offers-set | set 0 0 0 5 | reps other | answers'
      )
      expect(afterPresses(PAIR, [...asked, ...downs, 'wait', 'select'], ['view', 'log'])).toEqual([
        warmUpCardOf(0),
        expect.stringMatching(/^cancel-workout, plan, wearer, exercise 0, set 0 1 0 5 \|/),
      ])
    }
  })

  it('should have a sit-out only taken back', () => {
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
      'offers-set | sit-out 0 0 | take-back | answers'
    )
    // A Select close behind the one that asked takes nothing back.
    for (const selects of [1, 2, 40]) {
      expect(
        afterPresses(PAIR, toSitOut, [...selectSteps(selects, 1), 'view', 'log']).slice(-2)
      ).toEqual([
        'offers-set | sit-out 0 0 | take-back | answers',
        expect.stringContaining('sit-out 0 0'),
      ])
    }
    expect(viewAfter(PAIR, [...toSitOut, 'wait', 'select'])).toBe(warmUpCardOf(0))
  })

  it('should ask again who has the watch on, from who has, passing over a Select close behind', () => {
    const toWearer: ReadonlyArray<Button> = [...started, ...aSet, 'up', 'up', 'up', 'select']

    expect(afterPresses(PAIR, [...toWearer, 'select'], ['view', 'wearer-to-offer'])).toEqual([
      'offers-set | wearer | wearer 0 | answers',
      '0',
    ])
    expect(
      afterPresses(PAIR, [...toWearer, 'down', 'select'], ['view', 'wearer-to-offer'])
    ).toEqual([warmUpCardOf(1), '1'])
    expect(viewAfter(PAIR, [...toWearer, 'down', 'back'])).toBe(
      'offers-set | wearer | nothing | changes'
    )
  })

  it('should ask who has the watch on with nobody chosen where an earlier build kept nobody', () => {
    const [progress = ''] = afterPresses(PAIR, [...started, ...aSet], ['persisted 3'])
    // Version 3 ends before the wearer.
    const version3 = [3, ...progress.split(' ').slice(1, 17)].join(' ')
    const viewWith = (...buttons: ReadonlyArray<Button>): string | undefined =>
      run([
        ...pressedSteps(PAIR, [...started, ...aSet]),
        `persist-bytes 3 ${version3}`,
        // Another name than either lifter's, as the last wearer.
        'persist 8 12',
        'restart',
        'open',
        ...pressSteps(['up', 'up', 'up', 'select', ...buttons], FIRST_PRESS_AT + 600),
        'view',
      ]).at(-1)

    expect(viewWith('wait', 'select', 'up')).toBe('offers-set | wearer | wearer nobody | nothing')
    expect(viewWith('down')).toBe('offers-set | wearer | wearer 0 | answers')
    expect(viewWith('down', 'down')).toBe('offers-set | wearer | wearer 1 | answers')
    expect(viewWith('down', 'down', 'up')).toBe('offers-set | wearer | wearer 0 | answers')
    expect(viewWith('down', 'select')).toBe(warmUpCardOf(1))
  })

  it('should change nothing from its headings, the plan or, once finished, anywhere', () => {
    expect(viewAfter(PAIR, [...started, 'up', 'up', 'select'])).toBe(
      'offers-set | exercise 0 | nothing | nothing'
    )
    expect(viewAfter(PAIR, [...started, ...times(4, 'up'), 'select'])).toBe(
      'offers-set | plan | nothing | nothing'
    )
    const finished = [...pressedSteps(PAIR, [...started, ...aSet]), 'finish', 'open']
    const viewsUp = [2, 4].map((ups) =>
      run([
        ...finished,
        ...pressSteps([...times(ups, 'up'), 'select'], FIRST_PRESS_AT + 600),
        'view',
      ]).at(-1)
    )
    expect(viewsUp).toEqual([
      'sending | set 0 0 0 5 | nothing | nothing',
      'sending | wearer | nothing | nothing',
    ])
  })

  it('should go a line at a time, held to the heading before, and to the end on Down held or Back', () => {
    const at = (...buttons: ReadonlyArray<Button>): string | undefined =>
      viewAfter(PAIR, [
        ...twoEntered,
        // To Bench Press, and a set there.
        'down',
        'down',
        'select',
        ...aFirstSet,
        ...buttons,
      ])?.split(' | ')[1]

    expect(at('up')).toBe('set 1 0 0 5')
    expect([1, 2, 3, 4].map((holds) => at(...times(holds, 'hold-up')))).toEqual([
      'exercise 1',
      'exercise 0',
      'plan',
      'plan',
    ])
    expect(at('hold-up', 'hold-down')).toBe('warm-up-of 1')
    expect(at('hold-up', 'back')).toBe('warm-up-of 1')
    // Held where it jumps nowhere, Down is a press.
    expect(at('hold-down')).toBe('set-of 1')
    expect(at('down', 'down', 'back')).toBe('warm-up-of 1')
  })

  it('should leave the app on Back only from the first choice, or where nothing is chosen', () => {
    const lastPress = (...buttons: ReadonlyArray<Button>): string | undefined =>
      run(pressedSteps(PAIR, [...arrived, ...buttons])).at(-1)

    expect(lastPress('back')).toBe('leave')
    expect(lastPress('down', 'back')).toBe('stay')
    expect(lastPress('up', 'back')).toBe('stay')
    expect(lastPress('select', 'back')).toBe('done')
  })
})

describe('cancelling the workouts', () => {
  /** Salk's first set entered, Curie's warm-up offered. */
  const underWay: ReadonlyArray<Button> = [...started, ...aSet]
  const toTop: ReadonlyArray<Button> = [...underWay, ...times(5, 'hold-up'), 'up']
  const asksToCancel = 'asks-to-cancel | keep-lifting | nothing | answers'
  const cancelLine = 'offers-set | cancel-workout | nothing | answers'

  it('should be one Up above the plan, where holding Up stops', () => {
    expect(viewAfter(PAIR, [...underWay, ...times(5, 'hold-up')])).toBe(
      'offers-set | plan | nothing | nothing'
    )
    expect(viewAfter(PAIR, toTop)).toBe(cancelLine)
    expect(viewAfter(PAIR, [...toTop, 'hold-up'])).toBe(cancelLine)
  })

  it.each<readonly [string, ReadonlyArray<Button>, string]>([
    ['the line above the plan', [], 'plan'],
    ['the wearer', ['down', 'down'], 'wearer'],
  ])(
    'should keep the cursor on its line, from %s, when the workouts time out and the line above the plan goes',
    (_, downs, line) => {
      const results = afterPresses(
        PAIR,
        [...toTop, ...downs],
        [`finish-timed-out ${FIRST_PRESS_AT + 13 * 60 * 60}`, 'refresh', 'view']
      )

      expect(results).toEqual(['timed-out', 'refreshed', `sending | ${line} | nothing | nothing`])
    }
  )

  it('should open where it opened before the line was there: on the plan before the start, at the end of the log once under way', () => {
    expect(viewAfter(PAIR, [])).toBe(PLAN)
    expect(afterPresses(PAIR, underWay, ['restart', 'open', 'view']).at(-1)).toBe(warmUpCardOf(1))
    expect(viewAfter(PAIR, toTop)).toBe(cancelLine)
  })

  it('should ask first, from the line above the plan, on the answer that keeps the workouts, past a Select close behind', () => {
    expect(afterPresses(PAIR, [...toTop, 'select'], ['view', 'ignoring'])).toEqual([
      asksToCancel,
      'yes',
    ])
    // Back, and the answer that keeps them, go back to the line.
    expect(viewAfter(PAIR, [...toTop, 'select', 'back'])).toBe(cancelLine)
    expect(viewAfter(PAIR, [...toTop, 'select', 'wait', 'select'])).toBe(cancelLine)
    expect(viewAfter(PAIR, [...toTop, 'select', 'down'])).toBe(
      'asks-to-cancel | cancel-for-good | nothing | answers'
    )
  })

  it('should leave the session held as it was, its workouts not started and nothing kept, on the plan', () => {
    const results = afterPresses(
      PAIR,
      [...toTop, 'select', 'down', 'wait', 'select'],
      ['view', 'workouts', 'session', 'log']
    )

    expect(results).toEqual([
      PLAN,
      expect.stringMatching(/^not-started 0 /),
      `held ${wireText(PAIR)}`,
      'plan | shows-plan | start',
    ])
  })

  it('should be the third answer to finishing with sets left, which asks the same, and goes back to the end of the log', () => {
    const toFinishEarly: ReadonlyArray<Button> = [...underWay, ...times(10, 'down'), 'select']

    expect(afterPresses(PAIR, toFinishEarly, ['log']).at(-1)).toMatch(
      /\| asks-to-finish \| keep-lifting, finish, cancel-workout$/
    )
    expect(viewAfter(PAIR, [...toFinishEarly, 'down', 'down', 'select'])).toBe(asksToCancel)
    expect(viewAfter(PAIR, [...toFinishEarly, 'down', 'down', 'select', 'back'])).toBe(
      warmUpCardOf(1)
    )
    expect(viewAfter(PAIR, [...toFinishEarly, 'down', 'down', 'select', 'wait', 'select'])).toBe(
      warmUpCardOf(1)
    )
  })

  it.each<readonly [string, ReadonlyArray<Button>]>([
    ['the line above the plan', toTop],
    [
      '"Cancel workout" under finishing',
      [...underWay, ...times(10, 'down'), 'select', 'down', 'down'],
    ],
  ])('should not come of a run of Selects from %s, however long', (_, buttons) => {
    for (const apartMs of [1, FAST_PRESS_MS, 999]) {
      const results = run([
        ...pressedSteps(PAIR, buttons),
        ...selectSteps(40, apartMs, FIRST_PRESS_AT + 1000),
        'view',
        'workouts',
      ])

      expect(phaseOf(results.at(-1))).toBe('underway')
    }
  })

  it('should take a new plan waiting in place of the session held', () => {
    const results = run([
      ...pressedSteps(PAIR, underWay),
      `arrive ${wireText(NEW_SESSION)}`,
      'refresh',
      ...pressSteps(
        [...times(5, 'hold-up'), 'up', 'select', 'down', 'wait', 'select'],
        FIRST_PRESS_AT + 600
      ),
      'session',
      'workouts',
    ])

    expect(results.slice(-2)).toEqual([
      `held ${wireText(NEW_SESSION)}`,
      expect.stringMatching(/^not-started 0 /),
    ])
  })
})

describe('finishing', () => {
  const toFinishEarly: ReadonlyArray<Button> = [...started, ...aSet, ...times(10, 'down')]

  it('should ask with sets left, with Keep lifting chosen, and passing over a double press', () => {
    const asked: ReadonlyArray<Button> = [...toFinishEarly, 'select']

    expect(viewAfter(PAIR, [...asked, 'select'])).toBe(
      'asks-to-finish | keep-lifting | nothing | answers'
    )
    expect(viewAfter(PAIR, [...asked, 'wait', 'select'])).toBe(warmUpCardOf(1))
    expect(viewAfter(PAIR, [...asked, 'back'])).toBe(warmUpCardOf(1))
    expect(afterPresses(PAIR, [...asked, 'down', 'select'], ['view', 'workouts'])).toEqual([
      'sending | end | nothing | nothing',
      expect.stringMatching(/^finished/),
    ])
  })

  it('should go back to the plan with nothing entered, keeping nothing', () => {
    expect(
      afterPresses(
        PAIR,
        [...started, ...times(10, 'down'), 'select', 'down', 'select'],
        ['view', 'workouts']
      )
    ).toEqual([PLAN, expect.stringMatching(/^not-started/)])
  })

  it('should take one press once every set is done, after a second without one', () => {
    expect(viewAfter(PAIR, everySet)).toBe('all-done | finish | nothing | answers')
    expect(afterPresses(PAIR, [...everySet, 'wait', 'select'], ['view', 'workouts'])).toEqual([
      'sending | end | nothing | nothing',
      expect.stringMatching(/^finished/),
    ])
  })

  it.each([
    ['as the last set is done', everySet],
    ['on the way back to it from the log', [...everySet, 'wait', 'up', 'down'] as const],
    ['on the way back to it at once', [...everySet, 'wait', 'up', 'back'] as const],
  ])('should not come of a run of Selects %s, however long or slow it is', (_, buttons) => {
    for (const apartMs of [1, FAST_PRESS_MS, 400, 999]) {
      const results = run([
        ...pressedSteps(PAIR, buttons),
        ...selectSteps(40, apartMs, FIRST_PRESS_AT + 1000),
        'view',
        'workouts',
      ])

      expect(results.at(-2)).toBe('all-done | finish | nothing | answers')
      expect(phaseOf(results.at(-1))).toBe('underway')
    }
  })
})

describe('the finished workouts', () => {
  const finished: ReadonlyArray<string> = [
    ...pressedSteps(PAIR, [...started, ...aSet, ...aFirstSet]),
    'finish',
    'open',
  ]
  const afterFinish = (
    buttons: ReadonlyArray<Button>,
    steps: ReadonlyArray<string>
  ): ReadonlyArray<string> =>
    run([...finished, ...pressSteps(buttons, FIRST_PRESS_AT + 600), ...steps]).slice(-steps.length)

  it('should be discarded only by choosing to twice, off the answer that keeps them', () => {
    expect(afterFinish(['down', 'select'], ['view'])).toEqual([
      'asks-to-discard | keep-workouts | nothing | answers',
    ])
    expect(afterFinish(['down', 'select', 'wait', 'select'], ['view', 'workouts'])).toEqual([
      'sending | end | nothing | nothing',
      expect.stringMatching(/^finished/),
    ])
    expect(afterFinish(['down', 'select', 'back'], ['view'])).toEqual([
      'sending | end | nothing | nothing',
    ])
    expect(afterFinish(['down', 'select', 'down', 'select'], ['view', 'session'])).toEqual([
      'waits-for-plan | end | nothing | nothing',
      'none',
    ])
  })

  it('should not be asked about any more once the phone has them, the lifters staying in the log', () => {
    const received = ['received 0', 'refresh', 'view', 'received 1', 'refresh', 'view']

    expect(
      afterFinish(['down', 'select', 'down'], received).filter((_, step) => step % 3 === 2)
    ).toEqual([
      'asks-to-discard | discard-for-good | nothing | answers',
      'on-phone | end | nothing | nothing',
    ])
    expect(afterFinish(['up', 'up'], received).filter((_, step) => step % 3 === 2)).toEqual([
      'sending | set 0 1 0 5 | nothing | nothing',
      'on-phone | set 0 1 0 5 | nothing | nothing',
    ])
  })
})

describe('a new plan while workouts are under way', () => {
  const arrives = [`arrive ${wireText(NEW_SESSION)}`, 'refresh']
  const underWay = [...pressedSteps(PAIR, [...started, ...aSet])]
  const afterArrival = (
    buttons: ReadonlyArray<Button>,
    steps: ReadonlyArray<string>
  ): ReadonlyArray<string> =>
    run([
      ...underWay,
      'open',
      ...arrives,
      ...pressSteps(buttons, FIRST_PRESS_AT + 600),
      ...steps,
    ]).slice(-steps.length)

  const toNewPlan = times(10, 'down')

  it('should be the last choice, and ask before it takes the place of the workouts', () => {
    expect(afterArrival(toNewPlan, ['view'])).toEqual(['offers-set | new-plan | nothing | answers'])
    expect(afterArrival([...toNewPlan, 'select', 'select'], ['view', 'unanswered'])).toEqual([
      'asks-to-take-new-plan | keep-lifting | nothing | answers',
      'yes',
    ])
    expect(
      afterArrival([...toNewPlan, 'select', 'down', 'select'], ['view', 'session', 'workouts'])
    ).toEqual([PLAN, `held ${wireText(NEW_SESSION)}`, expect.stringMatching(/^not-started/)])
  })

  it.each([
    ['Keep lifting', ['wait', 'select'] as const],
    ['Back', ['back'] as const],
  ])('should be refused by %s, and stay a choice', (_, answer) => {
    expect(
      afterArrival([...toNewPlan, 'select', ...answer], ['unanswered', 'view', 'log', 'workouts'])
    ).toEqual([
      'no',
      warmUpCardOf(1),
      expect.stringMatching(/, finish-early, new-plan$/),
      expect.stringMatching(/^underway/),
    ])
  })

  it('should be no choice, nor asked about, once the phone sends the session held again', () => {
    const sentAgain = [`arrive ${wireText(PAIR)}`, 'refresh', 'view']

    expect(afterArrival(toNewPlan, sentAgain).at(-1)).toBe(
      'offers-set | finish-early | nothing | answers'
    )
    expect(afterArrival([...toNewPlan, 'select', 'down'], sentAgain).at(-1)).toBe(warmUpCardOf(1))
  })

  it('should ask again when another new plan takes its place, refusing neither unseen', () => {
    const third: Session.Type = { ...NEW_SESSION, id: '0011223344556677' }
    const thirdArrives = [`arrive ${wireText(third)}`, 'refresh']

    const results = afterArrival(
      [...toNewPlan, 'select', 'wait'],
      [...thirdArrives, 'view', 'ignoring', 'unanswered', 'log']
    )
    expect(results.slice(2)).toEqual([
      warmUpCardOf(1),
      'yes',
      'yes',
      expect.stringMatching(/, finish-early, new-plan$/),
    ])
    // The same one sent again is the same question.
    expect(afterArrival([...toNewPlan, 'select', 'down'], [...arrives, 'view']).at(-1)).toBe(
      'asks-to-take-new-plan | take-new-plan | nothing | answers'
    )
  })

  it('should leave Finish guarded when its choice goes from under the cursor', () => {
    const results = run([
      ...pressedSteps(PAIR, everySet),
      ...arrives,
      ...pressSteps(['wait', 'down'], FIRST_PRESS_AT + 600),
      'view',
      `arrive ${wireText(PAIR)}`,
      'refresh',
      ...selectSteps(40, FAST_PRESS_MS, FIRST_PRESS_AT + 1000),
      'view',
      'workouts',
    ])

    expect(results.filter((result) => result.includes(' | nothing | '))).toEqual([
      'all-done | new-plan | nothing | answers',
      'all-done | finish | nothing | answers',
    ])
    expect(phaseOf(results.at(-1))).toBe('underway')
  })

  it('should leave the lifters where they are, with what they were answering, whatever they do', () => {
    fc.assert(
      fc.property(startedAndPressedArbitrary, ({ session, buttons }) => {
        fc.pre(session.id !== NEW_SESSION.id)
        const [before, arrival, , after] = afterPresses(session, buttons, [
          'view',
          ...arrives,
          'view',
        ])

        // Before the start or once finished, the new plan is no choice.
        fc.pre(arrival === 'asks')
        expect(after).toBe(before)
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })
})

describe('workouts under way for over 12 hours', () => {
  const longAfter = FIRST_PRESS_AT + 13 * 60 * 60
  const underWay = pressedSteps(PAIR, [...started, ...aSet])

  it('should be finished and kept by "Take the new plan", which drops nothing', () => {
    const results = run([
      ...underWay,
      `arrive ${wireText(NEW_SESSION)}`,
      'refresh',
      ...pressSteps([...times(10, 'down'), 'select', 'down'], FIRST_PRESS_AT + 600),
      `press select ${longAfter}`,
      'view',
      'session',
      'workouts',
    ]).slice(-4)

    expect(results).toEqual([
      'timed-out',
      'sending | end | nothing | nothing',
      `held ${wireText(PAIR)}`,
      expect.stringMatching(/^finished .* \| 3 1 0 /),
    ])
  })

  it.each(['select', 'up', 'down'] as const)('should be finished at any press: %s', (button) => {
    expect(run([...underWay, `press ${button} ${longAfter}`, 'view', 'log']).slice(-3)).toEqual([
      'timed-out',
      'sending | end | nothing | nothing',
      'plan, wearer, exercise 0, set 0 0 0 5, finished | sending | discard',
    ])
  })
})

describe('any presses', () => {
  it('should show, opened again after a restart, the end of the log and the set under way', () => {
    fc.assert(
      fc.property(sessionArbitrary, buttonsArbitrary, (session, buttons) => {
        const results = afterPresses(session, buttons, [
          // A start cancelled by the last press is confirmed a moment after.
          `confirm-cancel ${FIRST_PRESS_AT + 10 * buttons.length}`,
          'open',
          'view',
          'log',
          'started-set',
          'workouts',
          'restart',
          'open',
          'view',
          'log',
          'started-set',
          'workouts',
        ])

        const [, , view = '', log, startedSet, workouts] = results
        expect(results.slice(8)).toEqual([view, log, startedSet, workouts])
        expect(/^(set|warm-up)-under-way/.test(view)).toBe(startedSet !== 'none')
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })

  /** Every entry the `log` step prints. */
  const entriesOf = (log = ''): ReadonlyArray<string> =>
    (log.split(' | ')[0] ?? '').split(', ').filter((line) => /^(set|sit-out) /.test(line))

  // The guard is what holds: a second without a press is what lets one finish.
  it('should be followed by no finish, drop or discard in a run of Selects, however long, but the one answer it may begin on', () => {
    fc.assert(
      fc.property(
        startedAndPressedArbitrary,
        fc.constantFrom(1, FAST_PRESS_MS, 999),
        fc.boolean(),
        ({ session, buttons }, apartMs, hasNewPlan) => {
          fc.pre(session.id !== NEW_SESSION.id)
          const steps = [
            ...pressedSteps(session, buttons),
            ...(hasNewPlan ? [`arrive ${wireText(NEW_SESSION)}`, 'refresh'] : []),
          ]
          const [ignoring, viewBefore = '', logBefore, sessionBefore, workoutsBefore, ...after] =
            run([
              ...steps,
              'ignoring',
              'view',
              'log',
              'session',
              'workouts',
              ...selectSteps(120, apartMs, FIRST_PRESS_AT + 2000),
              'log',
              'session',
              'workouts',
            ]).slice(steps.length)
          // Off the answer that keeps the workouts, a second after the last set, or
          // with an answer open: the lifters chose what the first Select gives.
          fc.pre(
            ignoring === 'yes' ||
              !/\| (finish|take-new-plan|discard-for-good) \||\| set .* \| reps|reps other|take-back/.test(
                viewBefore
              )
          )

          const [log, sessionAfter, workoutsAfter] = after.slice(-3)
          expect(sessionAfter).toBe(sessionBefore)
          const phaseBefore = phaseOf(workoutsBefore)
          // A lifter alone starts at Start.
          expect(
            phaseBefore === 'not-started' ? ['not-started', 'underway'] : [phaseBefore]
          ).toContain(phaseOf(workoutsAfter))
          expect(entriesOf(log).slice(0, entriesOf(logBefore).length)).toEqual(entriesOf(logBefore))
        }
      ),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should take every warm-up, enter every set and finish at the end of one run of Selects a second apart and a pause, for any session', () => {
    fc.assert(
      fc.property(sessionArbitrary, (session) => {
        const planned = session.exercises.flatMap((exercise) =>
          exercise.planned.flatMap((ofLifter) => (ofLifter === null ? [] : [ofLifter]))
        )
        const sets = planned.reduce((count, { sets: ofLifter }) => count + ofLifter, 0)
        const toStart =
          session.exercises.length > 3 ? times(session.exercises.length - 3, 'down') : []
        const start = session.lifters.length === 1 ? (['select'] as const) : wearerSaid

        const [view, workouts] = afterPresses(
          session,
          [...toStart, ...start],
          [
            // A Select a second after the one that started a warm-up ends it.
            ...selectSteps(2 * sets + session.exercises.length + 2 * planned.length, 1001),
            'view',
            'workouts',
          ]
        ).slice(-2)

        expect(view).toBe('all-done | finish | nothing | answers')
        expect(phaseOf(workouts)).toBe('underway')
      }),
      { numRuns: numRunsFor({ base: 25 }) }
    )
  })
})
