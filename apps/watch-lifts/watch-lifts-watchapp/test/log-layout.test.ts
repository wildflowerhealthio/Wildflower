import { type HostCDriver, numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import * as fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'

import {
  aFirstSet,
  arrived,
  aSet,
  buildLogDriver,
  type Button,
  FIRST_PRESS_AT,
  NEW_SESSION,
  PAIR,
  pressedSteps,
  pressSteps,
  started,
  startedAndPressedArbitrary,
  times,
  wearerSaid,
} from './log-driver.ts'
import { wireText } from './session-arbitrary.ts'

let driver: HostCDriver

beforeAll(() => {
  driver = buildLogDriver('watch-lifts-log-layout')
})

afterAll(() => {
  driver.dispose()
})

const run = (steps: ReadonlyArray<string>): ReadonlyArray<string> =>
  driver.run(steps.join('; ')).split('; ')

const SCREEN_HEIGHT = 228
const TOP_LINE_HEIGHT = 25

/** What the driver's `layout` step prints. */
interface Layout {
  readonly offset: number
  readonly highlightTop: number
  readonly highlightHeight: number
  readonly selectMiddle: number
  readonly pinned: string
  readonly heights: ReadonlyArray<number>
}

const layoutOf = (text = ''): Layout => {
  const [measures = '', heights = ''] = text.split(' |')
  const [offset, highlightTop, highlightHeight, selectMiddle, pinned = ''] = measures.split(' ')
  return {
    offset: Number(offset),
    highlightTop: Number(highlightTop),
    highlightHeight: Number(highlightHeight),
    selectMiddle: Number(selectMiddle),
    pinned,
    heights: heights.trim().split(' ').map(Number),
  }
}

const layoutAfter = (buttons: ReadonlyArray<Button>): Layout =>
  layoutOf(run([...pressedSteps(PAIR, buttons), 'layout']).at(-1))

/** Every number of a layout, in one list. */
const numbersOf = ({
  offset,
  highlightTop,
  highlightHeight,
  heights,
}: Layout): ReadonlyArray<number> => [offset, highlightTop, highlightHeight, ...heights]

describe('log_layout_make', () => {
  it('should show the whole plan of 3 exercises over Start', () => {
    expect(layoutAfter([])).toEqual({
      offset: 27,
      highlightTop: 27 + 25 + 3 * 48,
      highlightHeight: 28,
      selectMiddle: 210,
      pinned: 'none',
      heights: [25 + 3 * 48, 0, 28],
    })
  })

  it('should show every exercise at its full size, the first chosen', () => {
    // Plan, wearer, "Start with", then the exercises, down to the bottom.
    expect(layoutAfter(wearerSaid)).toEqual({
      offset: 2,
      highlightTop: 76,
      highlightHeight: 49,
      selectMiddle: 100,
      pinned: 'none',
      heights: [25, 25, 24, 49, 49, 49],
    })
  })

  it("should have the next set's card under the exercise's heading and the last set", () => {
    const { highlightTop, highlightHeight, pinned } = layoutAfter([
      ...started,
      ...aSet,
      ...aFirstSet,
    ])

    expect({ highlightTop, highlightHeight, pinned }).toEqual({
      highlightTop: 77,
      highlightHeight: 96,
      pinned: '0',
    })
  })

  it('should open the set the cursor is on, and more for its reps being changed', () => {
    const upTwo: ReadonlyArray<Button> = [...started, ...aSet, ...aFirstSet, 'up', 'up']

    expect(layoutAfter(upTwo).heights.slice(0, 6)).toEqual([25, 25, 25, 25, 78, 25])
    expect(layoutAfter([...upTwo, 'select']).heights.slice(0, 6)).toEqual([25, 25, 25, 25, 92, 25])
  })

  it("should have a warm-up's card where the lifters arrive, its line opened shorter than a set's, and as tall as one changed", () => {
    const arrival = layoutAfter(arrived)
    const warmedUp: ReadonlyArray<Button> = [...arrived, 'select', 'wait', 'select']

    expect(arrival.highlightHeight).toBe(74)
    expect(layoutAfter([...arrived, 'select']).heights.at(-1)).toBe(116 + 28)
    expect(layoutAfter([...warmedUp, 'up']).heights.slice(0, 5)).toEqual([25, 25, 25, 25, 56])
    expect(layoutAfter([...warmedUp, 'up', 'select']).heights.slice(0, 5)).toEqual([
      25, 25, 25, 25, 92,
    ])
  })

  it('should have what the cursor is on in sight under the top line, after any presses', () => {
    fc.assert(
      fc.property(startedAndPressedArbitrary, ({ session, buttons }) => {
        const [view = '', text] = run([...pressedSteps(session, buttons), 'view', 'layout']).slice(
          -2
        )
        const layout = layoutOf(text)
        const stop = view.split(' | ')[1] ?? ''
        // A plan of more exercises than fit is slid through instead.
        fc.pre(
          !stop.startsWith('plan') && !(stop.startsWith('end') && view.startsWith('shows-plan'))
        )

        const bottom = layout.highlightTop + layout.highlightHeight
        const top = TOP_LINE_HEIGHT + (layout.pinned === 'none' ? 0 : 25)
        expect(layout.highlightTop).toBeGreaterThanOrEqual(top)
        expect(bottom).toBeLessThanOrEqual(SCREEN_HEIGHT)
        // Clear of the arrow heads by Up and by Down.
        expect(layout.selectMiddle).toBeGreaterThan(28)
        expect(layout.offset).toBeLessThanOrEqual(27)
      }),
      { numRuns: numRunsFor({ base: 80 }) }
    )
  })

  it('should have each exercise of a longer plan at the top in turn, then the last three over Start', () => {
    const six = {
      ...PAIR,
      exercises: [...PAIR.exercises, ...PAIR.exercises],
    }
    const layouts = [0, 1, 2, 3].map((downs) =>
      layoutOf(run([...pressedSteps(six, times(downs, 'down')), 'layout']).at(-1))
    )

    expect(layouts.map(({ offset }) => offset)).toEqual([
      27,
      27 - 25 - 48,
      27 - 25 - 96,
      SCREEN_HEIGHT - (25 + 6 * 48 + 28),
    ])
  })

  it('should slide a longer plan under way as before the start, the line above the plan over it', () => {
    const six = { ...PAIR, exercises: [...PAIR.exercises, ...PAIR.exercises] }
    const underWayThenUp = (ups: number): readonly [string | undefined, Layout] => {
      const [view, layout] = run([
        ...pressedSteps(six, [...times(3, 'down'), ...wearerSaid, 'select', ...times(ups, 'up')]),
        'view',
        'layout',
      ]).slice(-2)
      return [view?.split(' | ')[1], layoutOf(layout)]
    }
    const inPlan = [3, 4, 5, 6].map(underWayThenUp)

    // Up from the warm-up's card: the heading, the wearer, then the plan from
    // its last exercise on the screen to its first.
    expect(inPlan.map(([stop]) => stop)).toEqual([
      'plan from 3',
      'plan from 2',
      'plan from 1',
      'plan',
    ])
    // Before the start the plan from 1 is at 27 - 25 - 48; the line above it
    // takes 25 more.
    expect(inPlan.map(([, { offset }]) => offset)).toEqual([
      27 - 50 - 3 * 48,
      27 - 50 - 2 * 48,
      27 - 50 - 48,
      27,
    ])
  })

  it('should leave everything where it is when a new plan arrives, whatever the cursor is on', () => {
    fc.assert(
      fc.property(startedAndPressedArbitrary, ({ session, buttons }) => {
        fc.pre(session.id !== NEW_SESSION.id)
        const [before, arrival, , after] = run([
          ...pressedSteps(session, buttons),
          'layout',
          `arrive ${wireText(NEW_SESSION)}`,
          'refresh',
          'layout',
        ]).slice(-4)
        fc.pre(arrival === 'asks')

        const [was, is] = [layoutOf(before), layoutOf(after)]
        expect({ ...is, heights: is.heights.slice(0, was.heights.length) }).toEqual(was)
      }),
      { numRuns: numRunsFor({ base: 80 }) }
    )
  })
})

describe('log_layout_on_the_way', () => {
  /** The way of the last of `buttons`, at each of `moments`. */
  const wayOf = (
    steps: ReadonlyArray<string>,
    lastPress: string,
    moments: ReadonlyArray<number>
  ): ReadonlyArray<Layout> =>
    run([...steps, 'mark-layout', lastPress, ...moments.map((ms) => `way ${ms}`), 'layout'])
      .slice(-moments.length - 1)
      .map(layoutOf)

  it('should start where it was, be there at 115 ms, up to 4 px past it, and still at 231', () => {
    const steps = pressedSteps(PAIR, [...started, ...aSet, ...aFirstSet])
    const [start, there, still, later, to] = wayOf(
      steps,
      `press down ${FIRST_PRESS_AT + 600}`,
      [0, 115, 231, 5000]
    )

    expect(start).toMatchObject({ highlightTop: 77, highlightHeight: 96 })
    expect(to).toMatchObject({ highlightTop: 104, highlightHeight: 96 })
    expect(there?.heights).toEqual(to?.heights)
    const pastBy = Math.abs((there?.highlightTop ?? 0) - (to?.highlightTop ?? 0))
    expect([3, 4]).toContain(pastBy)
    expect([still, later]).toEqual([to, to])
  })

  it('should go no more than 4 px outside where it was and where it belongs, and end there, for any press', () => {
    fc.assert(
      fc.property(
        startedAndPressedArbitrary,
        fc.constantFrom<Button>('up', 'down', 'select', 'back', 'hold-up', 'hold-down'),
        fc.integer({ min: 0, max: 300 }),
        ({ session, buttons }, lastButton, ms) => {
          const [press = ''] = pressSteps([lastButton], FIRST_PRESS_AT + 2000)
          const [start, shown, still, to] = wayOf(pressedSteps(session, buttons), press, [
            0,
            ms,
            231,
          ]).map(numbersOf)

          expect(still).toEqual(to)
          for (const [index, number] of (shown ?? []).entries()) {
            const ends = [start?.[index] ?? 0, to?.[index] ?? 0]
            expect(number).toBeGreaterThanOrEqual(Math.min(...ends) - 4)
            expect(number).toBeLessThanOrEqual(Math.max(...ends) + 4)
          }
        }
      ),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })
})
