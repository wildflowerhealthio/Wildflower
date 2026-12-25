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

// session-text.c words the session for the watch's screens, and session.c
// works out what goes on each end of the bar. Neither needs the SDK:
// buildHostCDriver compiles them with the host C compiler under the
// sanitizers, driven through session-text-driver.c, which takes each session
// as the wire bytes the phone sends.
const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')

let driver: HostCDriver

beforeAll(() => {
  driver = buildHostCDriver({
    name: 'watch-lifts-session-text',
    sources: [
      join(packageDir, 'test/session-text-driver.c'),
      join(packageDir, 'src/c/session-text.c'),
      join(packageDir, 'src/c/session-wire.c'),
      join(packageDir, 'src/c/session.c'),
    ],
  })
})

afterAll(() => {
  driver.dispose()
})

const fiveByFive = (load: number): Session.PlannedExercise => ({ load, sets: 5, reps: 5 })

const SESSION: Session.Type = {
  id: '0123456789abcdef',
  unit: '[lb_av]',
  barWeight: 45,
  lifters: [{ name: 'Ruth' }, { name: 'Chloe' }],
  exercises: [
    { exerciseId: 'squat', name: 'Squat', planned: [fiveByFive(60), fiveByFive(102.5)] },
    {
      exerciseId: 'deadlift',
      name: 'Deadlift',
      planned: [
        { load: 85, sets: 1, reps: 5 },
        { load: 85, sets: 3, reps: 5 },
      ],
    },
    { exerciseId: 'row', name: 'Bent Over Row', planned: [null, fiveByFive(55)] },
  ],
}

/** `SESSION` on a bar of `barWeight`, in `unit`. */
const onBar = (barWeight: number, unit: Session.LoadUnit = '[lb_av]'): Session.Type => ({
  ...SESSION,
  barWeight,
  unit,
})

/** A load as the watch words it: no decimals it doesn't need. */
const loadText = (load: number): string => String(load)

const loadArbitrary = fc.nat({ max: 2 * Session.MAX_LOAD }).map((halves) => halves / 2)

describe('session_text_format_load', () => {
  it.each([
    [0, '0'],
    [45, '45'],
    [102.5, '102.5'],
    [0.5, '0.5'],
    [Session.MAX_LOAD, '999.5'],
  ])('should write %f as %s', (load, text) => {
    expect(driver.run(`load ${load * 2}`)).toBe(text)
  })

  it('should write any load a Load holds whole, past the cap too', () => {
    fc.assert(
      fc.property(fc.nat({ max: 0xffff }), (halves) => {
        expect(driver.run(`load ${halves}`)).toBe(loadText(halves / 2))
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

describe('session_text_format_quarters', () => {
  it('should write any number of quarters exactly', () => {
    fc.assert(
      fc.property(fc.nat({ max: 0xffff }), (quarters) => {
        expect(driver.run(`quarters ${quarters}`)).toBe(loadText(quarters / 4))
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

describe('session_text_format_lifters', () => {
  it('should join two lifters with "and"', () => {
    expect(driver.run(`lifters ${wireText(SESSION)}`)).toBe('Ruth and Chloe')
  })

  it('should name a lifter alone', () => {
    const alone: Session.Type = {
      ...SESSION,
      lifters: [{ name: 'Ruth' }],
      exercises: [{ exerciseId: 'squat', name: 'Squat', planned: [fiveByFive(60)] }],
    }
    expect(driver.run(`lifters ${wireText(alone)}`)).toBe('Ruth')
  })

  it('should fit the two longest names', () => {
    const longest = { ...SESSION, lifters: [{ name: 'Christopher' }, { name: 'Maximiliana' }] }
    expect(driver.run(`lifters ${wireText(longest)}`)).toBe('Christopher and Maximiliana')
  })

  it('should write the names whole, whatever the session', () => {
    fc.assert(
      fc.property(sessionArbitrary, (session) => {
        expect(driver.run(`lifters ${wireText(session)}`)).toBe(
          session.lifters.map(({ name }) => name).join(' and ')
        )
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

describe('session_text_format_unit_and_bar', () => {
  it.each([
    ['pounds on a 45 lb bar', onBar(45), 'lb, 45 bar'],
    ['kilograms on a 20 kg bar', onBar(20, 'kg'), 'kg, 20 bar'],
    ['the heaviest bar', onBar(Session.MAX_LOAD, 'kg'), 'kg, 999.5 bar'],
  ])('should word %s', (_, session, text) => {
    expect(driver.run(`unit-and-bar ${wireText(session)}`)).toBe(text)
  })
})

describe('session_text_format_shared_sets_and_reps', () => {
  it.each([
    ['both lifters asked for the same', 0, '5x5'],
    ['lifters asked for different sets', 1, ''],
    ['the one lifter who has the exercise', 2, '5x5'],
  ])('should write the sets x reps of %s', (_, exercise, text) => {
    expect(driver.run(`shared ${exercise} ${wireText(SESSION)}`)).toBe(text)
  })

  it('should write none where the reps differ', () => {
    const session: Session.Type = {
      ...SESSION,
      exercises: [
        {
          exerciseId: 'squat',
          name: 'Squat',
          planned: [fiveByFive(60), { load: 60, sets: 5, reps: 3 }],
        },
      ],
    }
    expect(driver.run(`shared 0 ${wireText(session)}`)).toBe('')
  })

  it('should fit the most sets of the most reps', () => {
    const most = { load: 60, sets: Session.MAX_SETS, reps: Session.MAX_REPS }
    const session: Session.Type = {
      ...SESSION,
      exercises: [{ exerciseId: 'squat', name: 'Squat', planned: [most, most] }],
    }
    expect(driver.run(`shared 0 ${wireText(session)}`)).toBe('8x99')
  })
})

describe('session_text_format_planned', () => {
  it.each([
    ['the load alone where the sets x reps are shared', 0, 0, '60'],
    ['a half pound', 0, 1, '102.5'],
    ["the first lifter's sets x reps after the load where they differ", 1, 0, '85 1x5'],
    ["the second lifter's sets x reps after the load where they differ", 1, 1, '85 3x5'],
    ["a dash where the lifter's planned workout lacks the exercise", 2, 0, '-'],
    ['the load alone for the one lifter who has the exercise', 2, 1, '55'],
  ])('should write %s', (_, exercise, lifter, text) => {
    expect(driver.run(`planned ${exercise} ${lifter} ${wireText(SESSION)}`)).toBe(text)
  })

  it('should fit the heaviest load with the most sets of the most reps', () => {
    const session: Session.Type = {
      ...SESSION,
      exercises: [
        {
          exerciseId: 'squat',
          name: 'Squat',
          planned: [
            fiveByFive(60),
            { load: Session.MAX_LOAD, sets: Session.MAX_SETS, reps: Session.MAX_REPS },
          ],
        },
      ],
    }
    expect(driver.run(`planned 0 1 ${wireText(session)}`)).toBe('999.5 8x99')
  })

  it("should say every lifter's load and sets x reps, in the cell or shared beside the name", () => {
    fc.assert(
      fc.property(sessionArbitrary, fc.nat(), fc.nat(), (session, exerciseSeed, lifterSeed) => {
        // Arrange
        const exercise = exerciseSeed % session.exercises.length
        const lifter = lifterSeed % session.lifters.length
        const planned = session.exercises[exercise]?.planned[lifter] ?? null

        // Act
        const shared = driver.run(`shared ${exercise} ${wireText(session)}`)
        const cell = driver.run(`planned ${exercise} ${lifter} ${wireText(session)}`)

        // Assert
        if (planned === null) {
          expect(cell).toBe('-')
          return
        }
        const setsAndReps = `${planned.sets}x${planned.reps}`
        const load = loadText(planned.load)
        expect(cell).toBe(shared === '' ? `${load} ${setsAndReps}` : load)
        expect(shared === '' || shared === setsAndReps).toBe(true)
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })
})

describe('session_text_format_per_side', () => {
  it.each([
    ['a load over the bar', 45, 60, '7.5/side'],
    ['a half pound over a whole side', 45, 102.5, '28.75/side'],
    ['a quarter a side', 45, 45.5, '0.25/side'],
    ['the bar alone', 45, 45, '0/side'],
    ['a kilogram bar', 20, 42.5, '11.25/side'],
    ['the heaviest load', 45, Session.MAX_LOAD, '477.25/side'],
    ['the heaviest load on no bar', 0, Session.MAX_LOAD, '499.75/side'],
    ['a load just under the bar', 45, 44.5, 'less than the bar'],
    ['a load well under the bar', 45, 40, 'less than the bar'],
    ['no load at all', 45, 0, 'less than the bar'],
  ])('should word %s', (_, barWeight, load, text) => {
    expect(driver.run(`per-side ${load * 2} ${wireText(onBar(barWeight))}`)).toBe(text)
  })

  it('should never write a negative number: a side, or that the load is less than the bar', () => {
    fc.assert(
      fc.property(loadArbitrary, loadArbitrary, (barWeight, load) => {
        expect(driver.run(`per-side ${load * 2} ${wireText(onBar(barWeight))}`)).toBe(
          load < barWeight ? 'less than the bar' : `${loadText((load - barWeight) / 2)}/side`
        )
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })
})

describe('session_text_format_exercises_shown', () => {
  it.each([
    ['the first of a longer list', 0, 3, 5, '1-3 of 5'],
    ['the list scrolled to its end', 2, 3, 5, '3-5 of 5'],
    ['one exercise of the most', 5, 1, Session.MAX_EXERCISES, '6-6 of 6'],
    ['a lifter alone, three of six to the end', 3, 3, 6, '4-6 of 6'],
    ['a lifter alone on the finish screen, four of six to the end', 2, 4, 6, '3-6 of 6'],
    ['nothing when every exercise is shown', 0, 3, 3, ''],
    ['nothing when more would fit', 0, 4, 2, ''],
  ])('should write %s', (_, first, shownCount, exerciseCount, text) => {
    expect(driver.run(`exercises-shown ${first} ${shownCount} ${exerciseCount}`)).toBe(text)
  })
})
