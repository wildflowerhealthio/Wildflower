import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { BigDecimal, FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as Load from '../load/load.ts'
import { issuePathsOf, loadUnitArb, made } from '../test-helpers.ts'
import * as BarLoading from './bar-loading.ts'

const RUNS = numRunsFor({ base: 100 })

/** A load of `value` in `unit`. */
const loadOf = (value: number, unit: Load.Unit): Load.Type => made(Load.make({ value, unit }))

/** An amount as a lifter writes one, to the hundredth: `0` to `1000`. */
const hundredthsArb: fc.Arbitrary<number> = fc
  .integer({ min: 0, max: 100000 })
  .map((hundredths) => hundredths / 100)

/** A bar and a load in one unit. */
const barAndLoadArb = loadUnitArb.chain((unit) =>
  fc.record({
    bar: hundredthsArb.map((value) => loadOf(value, unit)),
    load: hundredthsArb.map((value) => loadOf(value, unit)),
  })
)

const decimalOf = BigDecimal.unsafeFromNumber

/** The case a load lands in, by the sign of how far it is over the bar. */
const TAG_BY_SIGN: Readonly<Record<number, BarLoading.Type['_tag']>> = {
  [-1]: 'LoadBelowBar',
  0: 'BarOnly',
  1: 'WeightPerSide',
}

describe('BarLoading', () => {
  it('should put on each side half of what the load is over the bar, exactly', () => {
    fc.assert(
      fc.property(barAndLoadArb, ({ bar, load }) => {
        const loading = made(BarLoading.make({ bar, load }))
        expect({
          tag: loading._tag,
          exact:
            loading._tag !== 'WeightPerSide' ||
            BigDecimal.equals(
              BigDecimal.sum(
                decimalOf(Load.valueOf(bar)),
                BigDecimal.multiply(decimalOf(loading.weight), decimalOf(2))
              ),
              decimalOf(Load.valueOf(load))
            ),
        }).toEqual({
          tag: TAG_BY_SIGN[Math.sign(Load.valueOf(load) - Load.valueOf(bar))],
          exact: true,
        })
      }),
      { numRuns: RUNS }
    )
  })

  it('should load the loads a lifter can check by eye', () => {
    const loadingOf = (value: number, unit: Load.Unit): BarLoading.Type =>
      made(BarLoading.make({ bar: BarLoading.COMMON_BAR[unit], load: loadOf(value, unit) }))
    expect([
      loadingOf(135, '[lb_av]'),
      loadingOf(100, '[lb_av]'),
      loadingOf(60, 'kg'),
      loadingOf(47.5, '[lb_av]'),
      loadingOf(45.5, '[lb_av]'),
      loadingOf(21.5, 'kg'),
      loadingOf(45, '[lb_av]'),
      loadingOf(15, 'kg'),
    ]).toEqual([
      { _tag: 'WeightPerSide', weight: 45 },
      { _tag: 'WeightPerSide', weight: 27.5 },
      { _tag: 'WeightPerSide', weight: 20 },
      { _tag: 'WeightPerSide', weight: 1.25 },
      { _tag: 'WeightPerSide', weight: 0.25 },
      { _tag: 'WeightPerSide', weight: 0.75 },
      { _tag: 'BarOnly' },
      { _tag: 'LoadBelowBar' },
    ])
  })

  it('should keep tenths exact rather than drifting', () => {
    expect(made(BarLoading.make({ bar: loadOf(20, 'kg'), load: loadOf(20.6, 'kg') }))).toEqual({
      _tag: 'WeightPerSide',
      weight: 0.3,
    })
  })

  it.each([
    ['[lb_av]', 'kg'],
    ['kg', '[lb_av]'],
  ] as const)(
    'should refuse a load in another unit than a bar in %s, naming it',
    (barUnit, loadUnit) => {
      expect(
        issuePathsOf(BarLoading.make({ bar: loadOf(20, barUnit), load: loadOf(60, loadUnit) }))
      ).toEqual(['load'])
    }
  )
})
