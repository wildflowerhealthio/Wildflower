import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildHostCDriver, type HostCDriver } from '@wildflowerhealthio/kitchen-sink/test'
import { Session } from '@wildflowerhealthio/watch-lifts-core-js/pkjs'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'

import { wireText } from './session-arbitrary.ts'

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
      join(packageDir, 'src/c/timeline.c'),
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

describe('what a lifter has left at an exercise', () => {
  it.each([
    ['the load and the sets before any', [], 0, 0, '60 lb 5x5'],
    [
      'the load and how many sets are left after some',
      startAndEnter(4, 5),
      0,
      1,
      '102.5 lb, 3 left',
    ],
    ['that every set is done', startAndEnter(10, 5), 0, 0, 'done'],
    [
      'that the lifter sat out, with sets entered or none',
      [...startAndEnter(4, 5), `sit-out 1 ${STARTED_AT + 600}`],
      0,
      1,
      'sat out',
    ],
    ["that the lifter's planned workout lacks it", [], 1, 0, 'not in workout'],
  ])('should say %s', (_, steps, exercise, lifter, text) => {
    expect(lastOf(SESSION, [...steps, `text left ${exercise} ${lifter}`])).toBe(text)
  })

  it('should fit the heaviest load with the most sets', () => {
    expect(lastOf(LONGEST_SESSION, ['text left 0 1'])).toBe('999.5 kg 8x99')
    expect(lastOf(LONGEST_SESSION, [...startAndEnter(1, 99), 'text left 0 0'])).toBe(
      '999.5 kg, 7 left'
    )
  })
})

describe('the sets of the session', () => {
  it.each([
    ['none entered', SESSION, 0, '0 of 15 sets'],
    ["both lifters' together", SESSION, 11, '11 of 15 sets'],
    ['the most of one exercise', LONGEST_SESSION, 16, '16 of 16 sets'],
  ])('should count %s', (_, session, entered, text) => {
    expect(lastOf(session, [...startAndEnter(entered, 5), 'text sets-of-session'])).toBe(text)
  })

  it('should count every set of the largest session', () => {
    const largest: Session.Type = {
      ...LONGEST_SESSION,
      exercises: Array.from({ length: Session.MAX_EXERCISES }, (_, exercise) => ({
        exerciseId: String(exercise),
        name: String(exercise),
        planned: [most, most],
      })),
    }

    expect(lastOf(largest, [...startAndEnter(96, 99), 'text sets-of-session'])).toBe(
      '96 of 96 sets'
    )
  })
})

describe('the reps entered at an exercise', () => {
  it.each([
    ['a dash for every set asked for before any is entered', [], 0, '- - - - -'],
    ['the reps entered, then dashes', startAndEnter(6, 4), 0, '4 4 4 - -'],
    ['every set', startAndEnter(10, 5), 1, '5 5 5 5 5'],
    [
      'the sets entered before a sit-out',
      [...startAndEnter(4, 5), `sit-out 1 ${STARTED_AT + 600}`],
      1,
      '5 5 - - -',
    ],
    [
      'a sit-out with no set entered',
      [`start ${STARTED_AT}`, `sit-out 0 ${STARTED_AT + 60}`],
      0,
      'sat out',
    ],
  ])('should write %s', (_, steps, lifter, text) => {
    expect(lastOf(SESSION, [...steps, `text entered-reps 0 ${lifter}`])).toBe(text)
  })

  it("should say an exercise the lifter's planned workout lacks is not in the workout", () => {
    expect(lastOf(SESSION, ['text entered-reps 1 0'])).toBe('not in workout')
  })

  it('should fit the most sets of the most reps', () => {
    const everySet = startAndEnter(2 * Session.MAX_SETS, Session.MAX_REPS)

    expect(lastOf(LONGEST_SESSION, [...everySet, 'text entered-reps 0 1'])).toBe(
      Array.from({ length: Session.MAX_SETS }, () => Session.MAX_REPS).join(' ')
    )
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
    ['the second the set is entered', 0, 'rest 0:00'],
    ['counting up in minutes and seconds', 102, 'rest 1:42'],
    ['a second before rested enough', 179, 'rest 2:59'],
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

  it("should count nothing while the watch's clock, set back, is before the set", () => {
    expect(lastOf(ALONE, [...aloneAfterOneSet, `text rest ${SET_ENTERED_AT - 30}`])).toBe(
      'rest 0:00'
    )
  })
})

describe('the words of the finished screen', () => {
  it('should say where each finished workout is: waiting, then on the phone, and no sets for a lifter with none', () => {
    const steps = [`start ${STARTED_AT}`, `enter 5 ${STARTED_AT + 60}`, 'finish']

    expect([
      lastOf(SESSION, [...steps, 'text finished-workout-place 0']),
      lastOf(SESSION, [...steps, 'mark-received 0', 'text finished-workout-place 0']),
      lastOf(SESSION, [...steps, 'text finished-workout-place 1']),
    ]).toEqual(['waiting', 'on the phone', 'no sets'])
  })
})
