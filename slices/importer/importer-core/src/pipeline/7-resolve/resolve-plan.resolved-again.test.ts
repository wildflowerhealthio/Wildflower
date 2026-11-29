import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, type DateTime } from 'effect'
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'

import type * as ImportPlan from '../plan/import-plan.ts'
import {
  afterPlanStep,
  generatedImportArbitrary,
  generatedPlanOf,
  nowAfter,
  planStepArbitrary,
} from './generated-import.test-helpers.ts'
import type * as PlanResolution from './plan-resolution.ts'
import { resolvePlanFromScratch } from './resolve-plan-from-scratch.test-helpers.ts'
import { NOW } from './resolve-plan.test-helpers.ts'
import { resolvePlan } from './resolve-plan.ts'

/**
 * Covers resolving a plan again and again as a reviewer changes it: each
 * resolution is the one worked out from scratch, whatever was resolved
 * before it.
 */

/**
 * How long the property may take: each run resolves up to nine plans twice,
 * once from scratch, so it runs for seconds on a loaded machine.
 */
const SEQUENCES_TIMEOUT_MILLIS = 30_000

/** A plan beside the instant it is resolved at. */
interface PlanAt {
  readonly plan: ImportPlan.Type
  readonly now: DateTime.DateTime
}

/** What a resolution says, as JSON: each record's label, id, resolved references and write. */
const jsonOf = (resolution: PlanResolution.Type): string =>
  JSON.stringify(
    resolution.map(({ label, id, resolvedReferences, written }) => ({
      label,
      id,
      resolvedReferences,
      written,
    }))
  )

describe('resolvePlan, a plan resolved after each reviewer step', () => {
  it(
    'should resolve every plan as it is resolved from scratch',
    { timeout: SEQUENCES_TIMEOUT_MILLIS },
    () => {
      fc.assert(
        fc.property(
          generatedImportArbitrary,
          fc.array(planStepArbitrary, { minLength: 1, maxLength: 8 }),
          (generated, steps) => {
            // Arrange
            const plans = Arr.scan(
              steps,
              { plan: generatedPlanOf(generated), now: NOW },
              ({ plan }, step): PlanAt => ({ plan: afterPlanStep(plan, step), now: nowAfter(step) })
            )

            // Act
            const resolutions = plans.map(({ plan, now }) => resolvePlan(plan, now))

            // Assert
            const fromScratch = plans.map(({ plan, now }) => resolvePlanFromScratch(plan, now))
            expect({ resolutions, json: resolutions.map(jsonOf) }).toEqual({
              resolutions: fromScratch,
              json: fromScratch.map(jsonOf),
            })
          }
        ),
        { numRuns: numRunsFor({ base: 100 }) }
      )
    }
  )
})
