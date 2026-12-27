import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { STATES_WORST_FIRST, type ValueState, worstStateOf } from './-value-state.ts'

const RUNS = numRunsFor({ base: 200 })

const statesArb: fc.Arbitrary<[ValueState, ...ValueState[]]> = fc
  .array(fc.constantFrom(...STATES_WORST_FIRST), { minLength: 1, maxLength: 12 })
  .map(([first = 'current', ...rest]) => [first, ...rest])

describe('worstStateOf', () => {
  it('should be one of the states, with none of them worse, in any order', () => {
    fc.assert(
      fc.property(
        statesArb.chain((states) =>
          fc.tuple(fc.constant(states), fc.shuffledSubarray(states, { minLength: states.length }))
        ),
        ([states, shuffled]) => {
          const worst = worstStateOf(states)
          expect({
            isOneOfThem: states.includes(worst),
            noneWorse: states.every(
              (state) => STATES_WORST_FIRST.indexOf(state) >= STATES_WORST_FIRST.indexOf(worst)
            ),
            sameInAnyOrder: worstStateOf([shuffled[0] ?? worst, ...shuffled.slice(1)]),
          }).toEqual({ isOneOfThem: true, noneWorse: true, sameInAnyOrder: worst })
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should put withdrawn above updated above new above current', () => {
    expect([
      worstStateOf(['current', 'withdrawn', 'updated']),
      worstStateOf(['new', 'updated']),
      worstStateOf(['current', 'new']),
      worstStateOf(['current']),
    ]).toEqual(['withdrawn', 'updated', 'new', 'current'])
  })
})
