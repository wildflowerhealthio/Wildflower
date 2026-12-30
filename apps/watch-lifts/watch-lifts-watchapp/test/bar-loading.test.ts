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

// The watch works out the weight a side in C (session.c) and writes it
// (session-text.c), and strength-core's BarLoading works it out for
// Strength; this test is what holds the two together. It needs no SDK:
// buildHostCDriver compiles them with the host C compiler under the
// sanitizers, driven through bar-loading-driver.c.
const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')

let driver: HostCDriver

beforeAll(() => {
  driver = buildHostCDriver({
    name: 'watch-lifts-bar-loading',
    sources: [
      join(packageDir, 'test/bar-loading-driver.c'),
      join(packageDir, 'src/c/session-text.c'),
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

/** How the watch loads a bar of `barWeight` for each of {@link EVERY_LOAD}, as the driver prints it. */
const watchLoadings = (unit: Session.LoadUnit, barWeight: number): Record<number, string> => {
  const session: Session.Type = {
    id: '0123456789abcdef',
    unit,
    barWeight,
    lifters: [{ name: 'Salk' }],
    exercises: [
      { exerciseId: 'squat', name: 'Squat', planned: [{ load: barWeight, sets: 5, reps: 5 }] },
    ],
  }
  const loadings = driver.run(wireText(session)).split(';')
  return Object.fromEntries(loadings.map((loading, halves) => [halves / 2, loading]))
}

/** What the driver prints for each loading with no weight a side. */
const PRINTED_WITHOUT_WEIGHT = { LoadBelowBar: 'below', BarOnly: 'bar' } as const

/** A loading from strength-core as the driver prints one, the weight a side written in full. */
const printedOf = (loading: BarLoading.Type): string =>
  loading._tag === 'WeightPerSide' ? String(loading.weight) : PRINTED_WITHOUT_WEIGHT[loading._tag]

/** The same loadings from strength-core. */
const strengthLoadings = (unit: Session.LoadUnit, barWeight: number): Record<number, string> =>
  Object.fromEntries(
    EVERY_LOAD.map((load) => [
      load,
      printedOf(
        made(
          BarLoading.make({
            bar: made(Load.make({ value: barWeight, unit })),
            load: made(Load.make({ value: load, unit })),
          })
        )
      ),
    ])
  )

describe('session_load_per_side', () => {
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

  it.each<[string, Session.LoadUnit, number, string]>([
    ['a load lighter than the bar', '[lb_av]', 40, 'below'],
    ['the bare bar', '[lb_av]', 45, 'bar'],
    ['a whole weight a side', '[lb_av]', 135, '45'],
    ['a half a side', '[lb_av]', 50, '2.5'],
    ['a quarter a side', '[lb_av]', 45.5, '0.25'],
    ['a quarter and a whole a side', '[lb_av]', 47.5, '1.25'],
    ['three quarters a side', 'kg', 21.5, '0.75'],
    ['the most a side on the common bar', 'kg', Session.MAX_LOAD, '489.75'],
  ])('should load %s', (_, unit, load, loading) => {
    expect(watchLoadings(unit, Load.valueOf(BarLoading.COMMON_BAR[unit]))[load]).toBe(loading)
  })
})
