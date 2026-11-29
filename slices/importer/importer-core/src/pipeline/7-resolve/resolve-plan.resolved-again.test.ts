import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, type DateTime, Option } from 'effect'
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'

import * as PlacedResource from '../3-place/placed-resource.ts'
import { copyOf, detached, prescription, tyraWire } from '../plan/import-plan.test-helpers.ts'
import * as ImportPlan from '../plan/import-plan.ts'
import * as RecordChoice from '../plan/record-choice.ts'
import {
  afterPlanStep,
  generatedImportArbitrary,
  generatedPlanOf,
  LATER,
  nowAfter,
  planStepArbitrary,
} from './generated-import.test-helpers.ts'
import type * as PlanResolution from './plan-resolution.ts'
import { resolvePlanFromScratch } from './resolve-plan-from-scratch.test-helpers.ts'
import { NOW, planWith, resolvedOf } from './resolve-plan.test-helpers.ts'
import { resolvePlan } from './resolve-plan.ts'

/**
 * Covers resolving a plan again and again as a reviewer changes it: each
 * resolution is the one worked out from scratch, whatever was resolved
 * before it, and a record whose inputs are as they were is the same object
 * it was.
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

/** Tyra, whose first name ends in 2026 and who goes by her second after it. */
const namedTyra = copyOf(
  detached(
    tyraWire('tyra', {
      name: [
        { family: 'Ashford', given: ['Tyra'], period: { end: '2026-12-31' } },
        { family: 'Brook', given: ['Tyra'] },
      ],
    })
  ),
  'tyra'
)

/** A Binary from another file, which names no record and which no record names. */
const unrelated = copyOf(
  detached({ resourceType: 'Binary', contentType: 'text/plain' }),
  'b-1',
  'b.har'
)

/** Whether each of `before`'s records is the same object as the record of its copy in `after`: its resolved record, its write and its resolved references. */
const sameObjectsOf = (
  before: PlanResolution.Type,
  after: PlanResolution.Type,
  copy: PlacedResource.Type
): {
  readonly record: boolean
  readonly written: boolean
  readonly resolvedReferences: boolean
} => {
  const [earlier, later] = [resolvedOf(before, copy), resolvedOf(after, copy)]
  return {
    record: earlier === later,
    written: Option.getOrNull(earlier.written) === Option.getOrNull(later.written),
    resolvedReferences: earlier.resolvedReferences === later.resolvedReferences,
  }
}

describe('resolvePlan, the same objects', () => {
  const plan = planWith(
    [namedTyra, prescription, unrelated],
    [
      [namedTyra, RecordChoice.SaveAsNewRecord()],
      [prescription, RecordChoice.SaveAsNewRecord()],
      [unrelated, RecordChoice.SaveAsNewRecord()],
    ]
  )

  it('should give the same resolved records each time one plan is resolved', () => {
    // Arrange
    const first = resolvePlan(plan, NOW)

    // Act
    const again = resolvePlan(plan, NOW)

    // Assert
    expect(again.map((resolved, index) => resolved === first[index])).toEqual([true, true, true])
  })

  it('should keep a record that neither names the record whose choice changed nor shares a server record with it, and resolve again the one that names it', () => {
    // Arrange
    const before = resolvePlan(plan, NOW)
    const changed = ImportPlan.choose(
      plan,
      [PlacedResource.recordKeyOf(namedTyra)],
      RecordChoice.DontAdd()
    )

    // Act
    const after = resolvePlan(changed, NOW)

    // Assert
    expect({
      unrelated: sameObjectsOf(before, after, unrelated),
      naming: sameObjectsOf(before, after, prescription),
    }).toEqual({
      unrelated: { record: true, written: true, resolvedReferences: true },
      naming: { record: false, written: false, resolvedReferences: false },
    })
  })

  it('should resolve again a record naming a stub whose name is read at another instant', () => {
    // Arrange
    const notAdded = ImportPlan.choose(
      plan,
      [PlacedResource.recordKeyOf(namedTyra)],
      RecordChoice.DontAdd()
    )
    const now = resolvePlan(notAdded, NOW)

    // Act
    const later = resolvePlan(notAdded, LATER)

    // Assert
    const subjectDisplayOf = (resolution: PlanResolution.Type): unknown =>
      Option.map(resolvedOf(resolution, prescription).written, (written) =>
        written.resourceType === 'MedicationRequest' ? written.subject?.display : null
      )
    expect({
      displays: [subjectDisplayOf(now), subjectDisplayOf(later)],
      same: sameObjectsOf(now, later, prescription),
    }).toEqual({
      displays: [Option.some('Tyra Ashford'), Option.some('Tyra Brook')],
      same: { record: false, written: false, resolvedReferences: false },
    })
  })
})
