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

// workouts-text.c words the workouts for the screens sets are entered on. It
// needs no SDK: buildHostCDriver compiles it with the host C compiler under
// the sanitizers, driven through workouts-driver.c's text steps, each after
// the presses that bring the workouts to what it words.
const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')

let driver: HostCDriver

beforeAll(() => {
  driver = buildHostCDriver({
    name: 'watch-lifts-workouts-text',
    sources: [
      join(packageDir, 'test/workouts-driver.c'),
      join(packageDir, 'src/c/bar-loading.c'),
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

/** Runs `steps` on workouts of `session` that begin reset, and returns the last step's output. */
const lastOf = (session: Session.Type, steps: ReadonlyArray<string>): string | undefined =>
  driver
    .run(`${wireText(session)} | ${steps.join('; ')}`)
    .split('; ')
    .at(-1)

const STARTED_AT = 1_800_000_000

const fiveByFive = (load: number): Session.PlannedExercise => ({ load, sets: 5, reps: 5 })

const SESSION: Session.Type = {
  id: '0123456789abcdef',
  unit: '[lb_av]',
  barWeight: 45,
  lifters: [{ name: 'Ruth' }, { name: 'Chloe' }],
  exercises: [
    { exerciseId: 'squat', name: 'Squat', planned: [fiveByFive(60), fiveByFive(102.5)] },
    { exerciseId: 'row', name: 'Bent Over Row', planned: [null, fiveByFive(55)] },
  ],
}

/** The longest names and the largest numbers a session carries, in kilograms. */
const most: Session.PlannedExercise = {
  load: Session.MAX_LOAD,
  sets: Session.MAX_SETS,
  reps: Session.MAX_REPS,
}
const LONGEST_SESSION: Session.Type = {
  ...SESSION,
  unit: 'kg',
  lifters: [{ name: 'Christopher' }, { name: 'Maximiliana' }],
  exercises: [{ exerciseId: 'thrust', name: 'Barbell Hip Thrusts', planned: [most, most] }],
}

/** Start, then `count` sets entered at `reps` a minute apart. */
const startAndEnter = (count: number, reps: number): ReadonlyArray<string> => [
  `start ${STARTED_AT}`,
  ...Array.from({ length: count }, (_, index) => `enter ${reps} ${STARTED_AT + 60 * (index + 1)}`),
]

describe('the words of a turn', () => {
  it.each([
    ['the first set of how many, counted from 1', SESSION, 'set-of-sets 0 5', '1 of 5'],
    ['the last of the most sets', SESSION, 'set-of-sets 7 8', '8 of 8'],
    ['a set entered', SESSION, 'set 7', 'set 8'],
    ['a set that took under a minute', SESSION, 'took 44', 'took 0:44'],
    ['the longest set', SESSION, 'took 255', 'took 4:15'],
    ['a set whose time is not known', SESSION, 'took 0', 'not timed'],
    ['a load in pounds', SESSION, 'load 120', '60 lb'],
    ['a half kilogram', LONGEST_SESSION, 'load 85', '42.5 kg'],
    ['the heaviest load', LONGEST_SESSION, 'load 1999', '999.5 kg'],
    ['a set to load and lift', SESSION, 'load-and-reps 205 5', '102.5 lb x 5'],
    [
      'the heaviest set of the most reps',
      LONGEST_SESSION,
      'load-and-reps 1999 99',
      '999.5 kg x 99',
    ],
    ['a set entered in short', SESSION, 'reps-of 4 5', '4 of 5'],
    ['the most reps in short', SESSION, 'reps-of 99 99', '99 of 99'],
    ['a short set against the reps asked for', SESSION, 'reps-of-asked-for 4 5', '4 of 5 reps'],
    ['more reps than asked for', SESSION, 'reps-of-asked-for 15 5', '15 of 5 reps'],
    ['the most reps', SESSION, 'reps-of-asked-for 99 99', '99 of 99 reps'],
    ['the most reps, one short', SESSION, 'reps-of-asked-for 98 99', '98 of 99 reps'],
  ])('should word %s', (_, session, words, text) => {
    expect(lastOf(session, [`text ${words}`])).toBe(text)
  })
})

describe('the words of the plates', () => {
  /** `SESSION` on a bar of `barWeight`, in `unit`. */
  const onBar = (barWeight: number, unit: Session.LoadUnit): Session.Type => ({
    ...SESSION,
    barWeight,
    unit,
  })
  const POUNDS = onBar(45, '[lb_av]')
  const KILOGRAMS = onBar(20, 'kg')

  it.each([
    ['one plate', POUNDS, 135, '45 a side', '45'],
    ['plates of different weights', POUNDS, 145, '45+5 a side', '45+5'],
    ['more than one of a weight', POUNDS, 290, '2x45+25+5+2.5 a side', '2x45+25+5+2.5'],
    ['fractional kilogram plates', KILOGRAMS, 97.5, '25+10+2.5+1.25 a side', '25+10+2.5+1.25'],
    ['the bare bar', POUNDS, 45, 'empty bar', 'empty bar'],
    ['a load lighter than the bar', POUNDS, 40, 'less than the bar', 'below the bar'],
    ['a remainder', POUNDS, 147.5, '45+5 a side, 1.25 short', '45+5, 1.25 short'],
    ['a remainder with no plates', POUNDS, 47.5, 'empty bar, 1.25 short', 'bar, 1.25 short'],
    [
      'a list as long as a session can ask for',
      onBar(0, 'kg'),
      988.5,
      '10x25+10x20+2x15+10+2.5+1.25 a side, 0.5 short',
      '10x25+10x20+2x15+10+2.5+1.25, 0.5 short',
    ],
  ])('should word %s', (_, session, load, inFull, inShort) => {
    expect({
      inFull: lastOf(session, [`text plates-in-full ${load * 2}`]),
      inShort: lastOf(session, [`text plates-in-short ${load * 2}`]),
    }).toEqual({ inFull, inShort })
  })
})

describe('the words of the plan', () => {
  const ONE_AND_THREE: Session.Type = {
    ...SESSION,
    exercises: [
      {
        exerciseId: 'deadlift',
        name: 'Deadlift',
        planned: [
          { load: 85, sets: 1, reps: 5 },
          { load: 95, sets: 3, reps: 5 },
        ],
      },
    ],
  }

  it.each([
    ['once for both lifters', SESSION, 0, '5x5'],
    ['of the one lifter asked', SESSION, 1, '5x5'],
    ["each lifter's where they differ", ONE_AND_THREE, 0, '1x5, 3x5'],
    ['the most there can be', LONGEST_SESSION, 0, '8x99'],
  ])('should say the sets and reps %s', (_, session, exercise, text) => {
    expect(lastOf(session, [`text sets-and-reps ${exercise}`])).toBe(text)
  })

  it('should say the sets and reps in the space it has for any session', () => {
    fc.assert(
      fc.property(sessionArbitrary, (session) => {
        const texts = session.exercises.map((_, exercise) =>
          lastOf(session, [`text sets-and-reps ${exercise}`])
        )

        expect(texts).toEqual(
          session.exercises.map(({ planned }) => {
            const asked = planned.flatMap((each) =>
              each === null ? [] : [`${each.sets}x${each.reps}`]
            )
            return [...new Set(asked)].join(', ')
          })
        )
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })
})

describe('what the other lifter does while a set is under way', () => {
  const underWay = (lifter: number, at: number): string => `start-set-of ${lifter} ${at}`

  it.each([
    [
      'what they lift next before their first set',
      SESSION,
      [`start ${STARTED_AT}`, underWay(0, STARTED_AT)],
      1,
      'next, 102.5 lb',
    ],
    [
      'their rest after one',
      SESSION,
      [...startAndEnter(1, 5), underWay(1, STARTED_AT + 100)],
      0,
      'resting 0:50',
    ],
    [
      'that they have done every set',
      LONGEST_SESSION,
      [...startAndEnter(15, 5), underWay(1, STARTED_AT + 1000)],
      0,
      'done here',
    ],
    [
      'that they sat out',
      SESSION,
      [`start ${STARTED_AT}`, `sit-out 0 ${STARTED_AT}`, underWay(1, STARTED_AT + 5)],
      0,
      'sat out',
    ],
    [
      'nothing at an exercise they are not asked for',
      SESSION,
      [`start ${STARTED_AT}`, `choose 1 ${STARTED_AT}`, underWay(1, STARTED_AT + 5)],
      0,
      '',
    ],
    [
      'the heaviest load',
      LONGEST_SESSION,
      [`start ${STARTED_AT}`, underWay(1, STARTED_AT)],
      0,
      'next, 999.5 kg',
    ],
  ])('should be %s', (_, session, steps, other, text) => {
    expect(lastOf(session, [...steps, `text meanwhile ${other} ${STARTED_AT + 110}`])).toBe(text)
  })
})

describe('the words of a rest', () => {
  /** The first lifter's set entered a minute after start, their rest 3 minutes. */
  const SET_ENTERED_AT = STARTED_AT + 60
  const aloneAfterOneSet = [`start ${STARTED_AT}`, `enter 5 ${SET_ENTERED_AT}`]
  const ALONE: Session.Type = {
    ...SESSION,
    lifters: [{ name: 'Ruth' }],
    exercises: [{ exerciseId: 'squat', name: 'Squat', planned: [fiveByFive(60)] }],
  }

  it.each([
    ['the second the set is entered', 0, 'resting 0:00'],
    ['counting up in minutes and seconds', 102, 'resting 1:42'],
    ['a second before rested enough', 179, 'resting 2:59'],
    ['rested enough', 180, 'rested 3:00'],
    ['counting on once rested enough', 642, 'rested 10:42'],
    ['past an hour, still in minutes', 3725, 'rested 62:05'],
    ['the longest text', 59_999, 'rested 999:59'],
    ['stopped at the longest text', 60_000, 'rested 999:59'],
  ])('should word %s', (_, secondsRested, expected) => {
    expect(
      lastOf(ALONE, [...aloneAfterOneSet, `text rest ${SET_ENTERED_AT + secondsRested}`])
    ).toBe(expected)
  })

  it('should word it as short as beside a name', () => {
    const inShort = [102, 180, 60_000].map((secondsRested) =>
      lastOf(ALONE, [...aloneAfterOneSet, `text rest-in-short ${SET_ENTERED_AT + secondsRested}`])
    )

    expect(inShort).toEqual(['rest 1:42', 'rested 3:00', 'rested 999:59'])
  })

  it("should count nothing while the watch's clock, set back, is before the set", () => {
    expect(lastOf(ALONE, [...aloneAfterOneSet, `text rest ${SET_ENTERED_AT - 30}`])).toBe(
      'resting 0:00'
    )
  })
})

describe('the words of the finished workouts', () => {
  it('should say where each finished workout is: sending, then on the phone, and no sets for a lifter with none', () => {
    const steps = [`start ${STARTED_AT}`, `enter 5 ${STARTED_AT + 60}`, 'finish']

    expect([
      lastOf(SESSION, [...steps, 'text finished-workout-place 0']),
      lastOf(SESSION, [...steps, 'mark-received 0', 'text finished-workout-place 0']),
      lastOf(SESSION, [...steps, 'text finished-workout-place 1']),
    ]).toEqual(['sending', 'on the phone', 'no sets'])
  })
})
