import { Derivation, DerivationPlan, SleepPerDay } from '@wildflowerhealthio/derivation-core'
import {
  foundOf,
  PATIENT_ID,
  sleepSpansOf,
  spanFieldsArb,
} from '@wildflowerhealthio/derivation-core/test-helpers'
import type { DerivationRead } from '@wildflowerhealthio/derivation-react'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  isDayWithValueIn,
  observationOfValue,
  planDaysOf,
  planMonthsOf,
  stateOf,
} from './-plan-days.ts'
import { STATES_WORST_FIRST } from './-value-state.ts'

const RUNS = numRunsFor({ base: 50 })

const CONTEXT = Derivation.contextFor(PATIENT_ID)

/**
 * A reading's plan of what the rule makes of one set of spans against what it saved
 * of another: so some values are new, some updated, some withdrawn and some
 * current.
 */
const readingArb: fc.Arbitrary<Pick<DerivationRead, 'plan'>> = fc
  .tuple(spanFieldsArb, spanFieldsArb)
  .map(([spansNow, spansWhenSaved]) => {
    return {
      plan: DerivationPlan.make(
        Derivation.run(SleepPerDay.derivation, sleepSpansOf(foundOf(spansWhenSaved)), CONTEXT).map(
          ({ observation }) => observation
        ),
        Derivation.run(SleepPerDay.derivation, sleepSpansOf(foundOf(spansNow)), CONTEXT)
      ),
    }
  })

describe('planDaysOf', () => {
  it('should place every value of the plan once, on the day the rule places it, newest day first', () => {
    fc.assert(
      fc.property(readingArb, (reading) => {
        const { plan } = reading
        const { days, undated } = planDaysOf(SleepPerDay.derivation, reading)
        const placedIds = [
          ...days.flatMap(({ values }) => values.map((value) => observationOfValue(value).id)),
          ...undated.map((value) => observationOfValue(value).id),
        ]
        const planIds = [
          ...plan.new.map(({ observation }) => observation.id),
          ...plan.updated.map(({ stored }) => stored.id),
          ...plan.orphaned.map(({ id }) => id),
          ...plan.current.map(({ stored }) => stored.id),
        ]
        expect({
          placedIds: placedIds.toSorted(),
          daysNewestFirst: days.map(({ day }) => day),
          eachOnItsDay: days.every(({ day, values }) =>
            values.every(
              (value) =>
                SleepPerDay.derivation
                  .daysOf(Derivation.ASSUMED_ZONE)(observationOfValue(value))
                  .join() === day
            )
          ),
        }).toEqual({
          placedIds: planIds.toSorted(),
          daysNewestFirst: [...new Set(days.map(({ day }) => day))].toSorted().toReversed(),
          eachOnItsDay: true,
        })
      }),
      { numRuns: RUNS }
    )
  })

  it("should give each day the worst of its values' states", () => {
    fc.assert(
      fc.property(readingArb, (reading) => {
        const { days } = planDaysOf(SleepPerDay.derivation, reading)
        expect(
          days.map(({ state, values }) => ({
            heldByAValue: values.some((value) => stateOf(value) === state),
            noValueWorse: values.every(
              (value) =>
                STATES_WORST_FIRST.indexOf(stateOf(value)) >= STATES_WORST_FIRST.indexOf(state)
            ),
          }))
        ).toEqual(days.map(() => ({ heldByAValue: true, noValueWorse: true })))
      }),
      { numRuns: RUNS }
    )
  })

  it('should split the days month by month, newest month first, each day in its own month once', () => {
    fc.assert(
      fc.property(readingArb, (reading) => {
        const { days } = planDaysOf(SleepPerDay.derivation, reading)
        const months = planMonthsOf(days)
        expect({
          days: months.flatMap((planMonth) => planMonth.days.map(({ day }) => day)),
          eachInItsMonth: months.every(({ month, days: daysOfMonth }) =>
            daysOfMonth.every(({ day }) => day.startsWith(`${month}-`))
          ),
        }).toEqual({ days: days.map(({ day }) => day), eachInItsMonth: true })
      }),
      { numRuns: RUNS }
    )
  })

  it('should count a day among those with a state when a value of it has that state, or every value is current', () => {
    fc.assert(
      fc.property(readingArb, (reading) => {
        const { days } = planDaysOf(SleepPerDay.derivation, reading)
        expect(
          days.map((planDay) => STATES_WORST_FIRST.map((state) => isDayWithValueIn(state)(planDay)))
        ).toEqual(
          days.map(({ values }) =>
            STATES_WORST_FIRST.map((state) =>
              state === 'current'
                ? values.every((value) => stateOf(value) === 'current')
                : values.some((value) => stateOf(value) === state)
            )
          )
        )
      }),
      { numRuns: RUNS }
    )
  })
})
