import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildHostCDriver,
  type HostCDriver,
  numRunsFor,
} from '@wildflowerhealthio/kitchen-sink/test'
import { BarLoading, Load } from '@wildflowerhealthio/strength-core'
import { made } from '@wildflowerhealthio/strength-core/test-helpers'
import { Session } from '@wildflowerhealthio/watch-lifts-core-js/pkjs'
import * as fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'

import { wireText } from './session-arbitrary.ts'

// bar-loading.c is strength-core's BarLoading written again in C, plates and
// rule both, and this test is what holds the two together. It needs no SDK:
// buildHostCDriver compiles it with the host C compiler under the sanitizers,
// driven through bar-loading-driver.c.
const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')

let driver: HostCDriver

beforeAll(() => {
  driver = buildHostCDriver({
    name: 'watch-lifts-bar-loading',
    sources: [
      join(packageDir, 'test/bar-loading-driver.c'),
      join(packageDir, 'src/c/bar-loading.c'),
      join(packageDir, 'src/c/session-wire.c'),
      join(packageDir, 'src/c/session.c'),
    ],
  })
})

afterAll(() => {
  driver.dispose()
})

const UNITS: ReadonlyArray<Session.LoadUnit> = ['[lb_av]', 'kg']

/** Every load a session may carry, lightest first. */
const EVERY_LOAD: ReadonlyArray<number> = Array.from(
  { length: 2 * Session.MAX_LOAD + 1 },
  (_, halves) => halves / 2
)

/** The loading one entry of the driver's line prints, as strength-core words it. */
const loadingOf = (printed: string): BarLoading.Type => {
  const [kind, remainder, ...plates] = printed.split(' ')
  switch (kind) {
    case 'below':
      return { _tag: 'LoadBelowBar' }
    case 'bar':
      return { _tag: 'BarOnly' }
    case 'plates':
      return {
        _tag: 'PlatesPerSide',
        plates: plates.flatMap((platesOfWeight) => {
          const [weight, count] = platesOfWeight.split('x').map(Number)
          return Array.from({ length: count }, () => weight / 4)
        }),
        remainder: Number(remainder) / 4,
      }
    default:
      throw new Error(`the driver printed ${printed}`)
  }
}

/** How the watch loads a bar of `barWeight` for each of {@link EVERY_LOAD}. */
const watchLoadings = (
  unit: Session.LoadUnit,
  barWeight: number
): Record<number, BarLoading.Type> => {
  const session: Session.Type = {
    id: '0123456789abcdef',
    unit,
    barWeight,
    lifters: [{ name: 'Ruth' }],
    exercises: [
      { exerciseId: 'squat', name: 'Squat', planned: [{ load: barWeight, sets: 5, reps: 5 }] },
    ],
  }
  const loadings = driver.run(wireText(session)).split(';').map(loadingOf)
  return Object.fromEntries(loadings.map((loading, halves) => [halves / 2, loading]))
}

/** The same loadings from strength-core, with its common plates. */
const strengthLoadings = (
  unit: Session.LoadUnit,
  barWeight: number
): Record<number, BarLoading.Type> =>
  Object.fromEntries(
    EVERY_LOAD.map((load) => [
      load,
      made(
        BarLoading.make({
          availablePlates: BarLoading.AvailablePlates.COMMON[unit],
          bar: made(Load.make({ value: barWeight, unit })),
          load: made(Load.make({ value: load, unit })),
        })
      ),
    ])
  )

describe('bar_loading_make', () => {
  it.each(
    UNITS.flatMap((unit) => [
      { unit, bar: 'the common bar', barWeight: Load.valueOf(BarLoading.COMMON_BAR[unit]) },
      // Nothing under the plates: the most weight a side any session can ask for.
      { unit, bar: 'a bar of no weight', barWeight: 0 },
    ])
  )(
    "should load every load a session may carry as strength-core's BarLoading does, on $bar in $unit",
    ({ unit, barWeight }) => {
      expect(watchLoadings(unit, barWeight)).toEqual(strengthLoadings(unit, barWeight))
    }
  )

  it('should load every load as BarLoading does on any bar a session may carry', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...UNITS),
        fc.nat({ max: 2 * Session.MAX_LOAD }).map((halves) => halves / 2),
        (unit, barWeight) => {
          expect(watchLoadings(unit, barWeight)).toEqual(strengthLoadings(unit, barWeight))
        }
      ),
      { numRuns: numRunsFor({ base: 5 }) }
    )
  })

  it.each<[string, Session.LoadUnit, number, BarLoading.Type]>([
    ['a load lighter than the bar', '[lb_av]', 40, { _tag: 'LoadBelowBar' }],
    ['the bare bar', '[lb_av]', 45, { _tag: 'BarOnly' }],
    [
      'plates of several weights, heaviest first',
      '[lb_av]',
      290,
      { _tag: 'PlatesPerSide', plates: [45, 45, 25, 5, 2.5], remainder: 0 },
    ],
    [
      'fractional kilogram plates',
      'kg',
      42.5,
      { _tag: 'PlatesPerSide', plates: [10, 1.25], remainder: 0 },
    ],
    [
      'a remainder the plates cannot make',
      '[lb_av]',
      97.5,
      { _tag: 'PlatesPerSide', plates: [25], remainder: 1.25 },
    ],
    [
      'a load over the bar by less than the lightest pair',
      '[lb_av]',
      47.5,
      { _tag: 'PlatesPerSide', plates: [], remainder: 1.25 },
    ],
  ])('should load %s', (_, unit, load, loading) => {
    expect(watchLoadings(unit, Load.valueOf(BarLoading.COMMON_BAR[unit]))[load]).toEqual(loading)
  })
})
