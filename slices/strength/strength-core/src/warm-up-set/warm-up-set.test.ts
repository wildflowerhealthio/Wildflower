import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { BigDecimal, FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as Load from '../load/load.ts'
import { issuePathsOf, loadUnitArb, made } from '../test-helpers.ts'
import * as WarmUpSet from './warm-up-set.ts'

const RUNS = numRunsFor({ base: 100 })

/** A load of `value` in `unit`. */
const loadOf = (value: number, unit: Load.Unit): Load.Type => made(Load.make({ value, unit }))

/** An amount as a lifter writes one, to the hundredth: `0` to `max`. */
const hundredthsArb = (max: number): fc.Arbitrary<number> =>
  fc.integer({ min: 0, max: max * 100 }).map((hundredths) => hundredths / 100)

/** A bar, a load step and a work load, all in one unit. */
const warmUpArb = loadUnitArb.chain((unit) =>
  fc.record({
    bar: hundredthsArb(50).map((value) => loadOf(value, unit)),
    loadStep: fc.constantFrom(0.5, 1, 1.25, 2.5, 5, 10),
    workLoad: hundredthsArb(600).map((value) => loadOf(value, unit)),
  })
)

/** Whether `value` is a whole multiple of `step`, in exact decimals. */
const isMultipleOf = (value: number, step: number): boolean =>
  BigDecimal.isZero(
    BigDecimal.unsafeRemainder(
      BigDecimal.unsafeFromNumber(value),
      BigDecimal.unsafeFromNumber(step)
    )
  )

describe('WarmUpSet', () => {
  it('should start on the empty bar and climb strictly, below the work load, in multiples of the step', () => {
    fc.assert(
      fc.property(warmUpArb, (warmUp) => {
        const loads = made(WarmUpSet.before(warmUp)).map(({ load }) => Load.valueOf(load))
        const [firstOnBar, secondOnBar, ...ramp] = loads
        expect({
          onBar: loads.length === 0 ? [] : [firstOnBar, secondOnBar],
          rampClimbsFromBar: ramp.every(
            (load, index) => load > (index === 0 ? Load.valueOf(warmUp.bar) : ramp[index - 1])
          ),
          rampOffStep: ramp.filter((load) => !isMultipleOf(load, warmUp.loadStep)),
          atOrAboveWorkLoad: loads.filter((load) => load >= Load.valueOf(warmUp.workLoad)),
          rampSets: loads.length === 0 || (ramp.length >= 1 && ramp.length <= 3),
        }).toEqual({
          onBar: loads.length === 0 ? [] : [Load.valueOf(warmUp.bar), Load.valueOf(warmUp.bar)],
          rampClimbsFromBar: true,
          rampOffStep: [],
          atOrAboveWorkLoad: [],
          rampSets: true,
        })
      }),
      { numRuns: RUNS }
    )
  })

  it('should keep every set in the work load unit', () => {
    fc.assert(
      fc.property(warmUpArb, (warmUp) => {
        expect(
          made(WarmUpSet.before(warmUp)).filter(
            ({ load }) => Load.unitOf(load) !== Load.unitOf(warmUp.workLoad)
          )
        ).toEqual([])
      }),
      { numRuns: RUNS }
    )
  })

  it('should warm up for the loads a lifter can check by eye', () => {
    const warmUpOf = (value: number): readonly (readonly [number, number])[] =>
      made(
        WarmUpSet.before({
          bar: loadOf(45, '[lb_av]'),
          loadStep: 5,
          workLoad: loadOf(value, '[lb_av]'),
        })
      ).map(({ load, reps }) => [Load.valueOf(load), reps] as const)
    expect([warmUpOf(225), warmUpOf(135), warmUpOf(65), warmUpOf(50), warmUpOf(45)]).toEqual([
      [
        [45, 5],
        [45, 5],
        [115, 5],
        [150, 3],
        [185, 2],
      ],
      [
        [45, 5],
        [45, 5],
        [80, 5],
        [95, 3],
        [115, 2],
      ],
      [
        [45, 5],
        [45, 5],
        [50, 5],
        [55, 3],
        [60, 2],
      ],
      [],
      [],
    ])
  })

  it('should warm up in kilograms on the 20 kg bar', () => {
    expect(
      made(
        WarmUpSet.before({ bar: loadOf(20, 'kg'), loadStep: 2.5, workLoad: loadOf(60, 'kg') })
      ).map(({ load, reps }) => [Load.valueOf(load), reps])
    ).toEqual([
      [20, 5],
      [20, 5],
      [35, 5],
      [42.5, 3],
      [50, 2],
    ])
  })

  it('should refuse a bar in another unit than the work load, or a step that is not positive, naming each', () => {
    expect(
      issuePathsOf(
        WarmUpSet.before({ bar: loadOf(20, 'kg'), loadStep: 0, workLoad: loadOf(135, '[lb_av]') })
      )
    ).toEqual(['bar', 'loadStep'])
  })
})
