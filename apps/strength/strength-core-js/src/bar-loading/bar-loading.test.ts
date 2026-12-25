import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, BigDecimal, FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as Load from '../load/load.ts'
import { issuePathsOf, loadUnitArb, made } from '../test-helpers.ts'
import * as BarLoading from './bar-loading.ts'

const RUNS = numRunsFor({ base: 100 })

/** A load of `value` in `unit`. */
const loadOf = (value: number, unit: Load.Unit): Load.Type => made(Load.make({ value, unit }))

/** Plates of distinct weights in `unit`, at most a few pairs of each. */
const availablePlatesArb = (unit: Load.Unit): fc.Arbitrary<BarLoading.AvailablePlates.Type> =>
  fc
    .uniqueArray(
      fc.record({
        weight: fc.integer({ min: 25, max: 5000 }).map((hundredths) => hundredths / 100),
        pairs: fc.nat({ max: 4 }),
      }),
      { minLength: 1, maxLength: 6, selector: (platePairs) => platePairs.weight }
    )
    .map((plates) => made(BarLoading.AvailablePlates.make({ unit, plates })))

/** An amount as a lifter writes one, to the hundredth: `0` to `1000`. */
const hundredthsArb: fc.Arbitrary<number> = fc
  .integer({ min: 0, max: 100000 })
  .map((hundredths) => hundredths / 100)

/** Plates on hand, a bar and a load, all in one unit. */
const loadingInputsArb = loadUnitArb.chain((unit) =>
  fc.record({
    availablePlates: fc.oneof(
      availablePlatesArb(unit),
      fc.constant(BarLoading.AvailablePlates.COMMON[unit])
    ),
    bar: hundredthsArb.map((value) => loadOf(value, unit)),
    load: hundredthsArb.map((value) => loadOf(value, unit)),
  })
)

/** The plates for one side, or none, and the remainder, when there are plates per side. */
const platesPerSideOf = (
  loading: BarLoading.Type
): { readonly plates: readonly number[]; readonly remainder: number } =>
  loading._tag === 'PlatesPerSide' ? loading : { plates: [], remainder: 0 }

const decimalOf = BigDecimal.unsafeFromNumber

/** The case a load lands in, by the sign of how far it is over the bar. */
const TAG_BY_SIGN: Readonly<Record<number, BarLoading.Type['_tag']>> = {
  [-1]: 'LoadBelowBar',
  0: 'BarOnly',
  1: 'PlatesPerSide',
}

describe('BarLoading', () => {
  it('should load the bar so that the plates on both sides, the bar and the remainder on both sides make the load exactly', () => {
    fc.assert(
      fc.property(loadingInputsArb, ({ availablePlates, bar, load }) => {
        const loading = made(BarLoading.make({ availablePlates, bar, load }))
        const { plates, remainder } = platesPerSideOf(loading)
        const onBar = BigDecimal.sumAll([
          decimalOf(Load.valueOf(bar)),
          BigDecimal.multiply(BigDecimal.sumAll(plates.map(decimalOf)), decimalOf(2)),
          BigDecimal.multiply(decimalOf(remainder), decimalOf(2)),
        ])
        expect({
          tag: loading._tag,
          exact:
            loading._tag === 'LoadBelowBar' ||
            BigDecimal.equals(onBar, decimalOf(Load.valueOf(load))),
        }).toEqual({
          tag: TAG_BY_SIGN[Math.sign(Load.valueOf(load) - Load.valueOf(bar))],
          exact: true,
        })
      }),
      { numRuns: RUNS }
    )
  })

  it('should put on each side only plates on hand, never more pairs of a weight than there are, heaviest first', () => {
    fc.assert(
      fc.property(loadingInputsArb, ({ availablePlates, bar, load }) => {
        const { plates } = platesPerSideOf(made(BarLoading.make({ availablePlates, bar, load })))
        const pairsOnHand = new Map(
          availablePlates.plates.map((platePairs) => [platePairs.weight, platePairs.pairs])
        )
        expect({
          heaviestFirst: plates.every(
            (weight, index) => index === 0 || weight <= plates[index - 1]
          ),
          overdrawn: Object.entries(Arr.groupBy(plates, String)).filter(
            ([weight, used]) => used.length > (pairsOnHand.get(Number(weight)) ?? 0)
          ),
        }).toEqual({ heaviestFirst: true, overdrawn: [] })
      }),
      { numRuns: RUNS }
    )
  })

  it('should leave less than the lightest plate per side when the common plates suffice', () => {
    fc.assert(
      fc.property(
        loadUnitArb,
        fc.integer({ min: 0, max: 80000 }).map((hundredths) => hundredths / 100),
        (unit, value) => {
          const availablePlates = BarLoading.AvailablePlates.COMMON[unit]
          const lightestPlate = Math.min(...availablePlates.plates.map(({ weight }) => weight))
          const { remainder } = platesPerSideOf(
            made(
              BarLoading.make({
                availablePlates,
                bar: BarLoading.COMMON_BAR[unit],
                load: loadOf(Load.valueOf(BarLoading.COMMON_BAR[unit]) + value, unit),
              })
            )
          )
          expect(remainder).toBeLessThan(lightestPlate)
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should load the loads a lifter can check by eye', () => {
    const loadingOf = (value: number, unit: Load.Unit): BarLoading.Type =>
      made(
        BarLoading.make({
          availablePlates: BarLoading.AvailablePlates.COMMON[unit],
          bar: BarLoading.COMMON_BAR[unit],
          load: loadOf(value, unit),
        })
      )
    expect([
      loadingOf(135, '[lb_av]'),
      loadingOf(100, '[lb_av]'),
      loadingOf(60, 'kg'),
      loadingOf(315, '[lb_av]'),
      loadingOf(47.5, '[lb_av]'),
      loadingOf(45, '[lb_av]'),
      loadingOf(15, 'kg'),
    ]).toEqual([
      { _tag: 'PlatesPerSide', plates: [45], remainder: 0 },
      { _tag: 'PlatesPerSide', plates: [25, 2.5], remainder: 0 },
      { _tag: 'PlatesPerSide', plates: [20], remainder: 0 },
      { _tag: 'PlatesPerSide', plates: [45, 45, 45], remainder: 0 },
      { _tag: 'PlatesPerSide', plates: [], remainder: 1.25 },
      { _tag: 'BarOnly' },
      { _tag: 'LoadBelowBar' },
    ])
  })

  it('should keep tenths exact rather than drifting', () => {
    expect(
      made(
        BarLoading.make({
          availablePlates: made(
            BarLoading.AvailablePlates.make({ unit: 'kg', plates: [{ weight: 0.1, pairs: 3 }] })
          ),
          bar: loadOf(20, 'kg'),
          load: loadOf(20.6, 'kg'),
        })
      )
    ).toEqual({ _tag: 'PlatesPerSide', plates: [0.1, 0.1, 0.1], remainder: 0 })
  })

  it('should refuse a bar or a load in another unit than the plates, naming it', () => {
    fc.assert(
      fc.property(
        loadUnitArb,
        fc.constantFrom(['bar'], ['load'], ['bar', 'load']),
        (unit, inOtherUnit) => {
          const otherUnit: Load.Unit = unit === 'kg' ? '[lb_av]' : 'kg'
          const unitOf = (field: string): Load.Unit =>
            inOtherUnit.includes(field) ? otherUnit : unit
          expect(
            issuePathsOf(
              BarLoading.make({
                availablePlates: BarLoading.AvailablePlates.COMMON[unit],
                bar: loadOf(20, unitOf('bar')),
                load: loadOf(60, unitOf('load')),
              })
            )
          ).toEqual(inOtherUnit)
        }
      ),
      { numRuns: RUNS }
    )
  })
})

describe('BarLoading.AvailablePlates', () => {
  it('should order the plates heaviest first, whatever order they are given in', () => {
    fc.assert(
      fc.property(
        loadUnitArb,
        fc.shuffledSubarray([1.25, 2.5, 5, 10, 15, 20, 25]),
        (unit, weights) => {
          const availablePlates = made(
            BarLoading.AvailablePlates.make({
              unit,
              plates: weights.map((weight) => ({ weight, pairs: 1 })),
            })
          )
          expect(availablePlates.plates.map(({ weight }) => weight)).toEqual(
            weights.toSorted((a, b) => b - a)
          )
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should refuse a weight that is not positive, pairs that are not whole, and a weight given twice', () => {
    expect(
      [
        [{ weight: 0, pairs: 1 }],
        [{ weight: 2.5, pairs: 1.5 }],
        [
          { weight: 5, pairs: 1 },
          { weight: 5, pairs: 2 },
        ],
      ].map((plates) => issuePathsOf(BarLoading.AvailablePlates.make({ unit: '[lb_av]', plates })))
    ).toEqual([['plates.0.weight'], ['plates.0.pairs'], ['plates']])
  })

  it('should name a refused plate by its index as given, not as sorted', () => {
    expect(
      issuePathsOf(
        BarLoading.AvailablePlates.make({
          unit: '[lb_av]',
          plates: [
            { weight: 2.5, pairs: 1 },
            { weight: 45, pairs: -1 },
            { weight: 0, pairs: 1 },
            { weight: 25, pairs: 1 },
          ],
        })
      )
    ).toEqual(['plates.1.pairs', 'plates.2.weight'])
  })

  it('should hold the common plates in each unit, plenty of pairs of each', () => {
    expect(
      Object.values(BarLoading.AvailablePlates.COMMON).map((availablePlates) =>
        availablePlates.plates.map(({ weight }) => weight)
      )
    ).toEqual([
      [45, 35, 25, 10, 5, 2.5],
      [25, 20, 15, 10, 5, 2.5, 1.25],
    ])
  })
})
