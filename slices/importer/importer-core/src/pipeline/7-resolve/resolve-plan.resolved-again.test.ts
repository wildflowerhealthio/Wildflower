import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, type DateTime, Option } from 'effect'
import fc from 'fast-check'
import { describe, expect, it, vi } from 'vite-plus/test'

import type * as PlacedResource from '../3-place/placed-resource.ts'
import * as IncomingRecord from '../4-group/incoming-record.ts'
import * as MatchedRecord from '../5-match/matched-record.ts'
import * as MatchedRecords from '../5-match/matched-records.ts'
import {
  copyOf,
  detached,
  type MatchedBy,
  prescription,
  stored,
  tyraWire,
} from '../plan/import-plan.test-helpers.ts'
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
import { NOW, planWith, resolvedOf } from './resolve-plan.test-helpers.ts'
import { resolvePlan } from './resolve-plan.ts'

/**
 * Covers resolving a plan again and again as a reviewer changes it: the
 * resolution is the one a fresh instance of the module gives, whatever was
 * resolved before it, and a record whose inputs are as they were is the same object
 * it was.
 */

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

/**
 * `resolvePlan` of a fresh instance of its module and every module under it,
 * every memo empty: what resolving a plan gives with nothing resolved
 * before.
 */
const freshResolvePlan = async (): Promise<typeof resolvePlan> => {
  vi.resetModules()
  const fresh = await import('./resolve-plan.ts')
  return fresh.resolvePlan
}

/**
 * How long the property may take: each run loads a fresh instance of the
 * module, about 150 ms, beside resolving up to forty plans.
 */
const SEQUENCES_TIMEOUT_MILLIS = 30_000

describe('resolvePlan, a plan resolved after each reviewer step', () => {
  it(
    'should resolve the last plan as a fresh instance, every memo empty, resolves it',
    { timeout: SEQUENCES_TIMEOUT_MILLIS },
    async () => {
      await fc.assert(
        fc.asyncProperty(
          generatedImportArbitrary,
          fc.array(planStepArbitrary, { minLength: 1, maxLength: 40 }),
          async (generated, steps) => {
            // Arrange
            const plans = Arr.scan(
              steps,
              { plan: generatedPlanOf(generated), now: NOW },
              ({ plan }, step): PlanAt => ({ plan: afterPlanStep(plan, step), now: nowAfter(step) })
            )
            const { plan: lastPlan, now: lastNow } = Arr.lastNonEmpty(plans)

            // Act
            const last = Arr.lastNonEmpty(Arr.map(plans, ({ plan, now }) => resolvePlan(plan, now)))

            // Assert
            const fresh = (await freshResolvePlan())(lastPlan, lastNow)
            expect({ last, json: jsonOf(last) }).toEqual({ last: fresh, json: jsonOf(fresh) })
          }
        ),
        { numRuns: numRunsFor({ base: 20, minimum: 5 }) }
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
  it('should write a record saved as new under the fresh id its plan holds, though the same resource was written under another before', () => {
    // Arrange
    const serverUnderDerivedId: MatchedBy = (records, externalReferences) =>
      MatchedRecords.make({
        ...MatchedRecords.unmatched(records, externalReferences),
        records: records.map((record) =>
          MatchedRecord.make({
            record,
            candidates: [],
            serverRecordUnderDerivedId: Option.some(
              stored({ ...tyraWire('tyra'), id: namedTyra.provisionalId.id })
            ),
          })
        ),
      })
    const drawn = planWith(
      [namedTyra],
      [[namedTyra, RecordChoice.SaveAsNewRecord()]],
      serverUnderDerivedId
    )
    const before = resolvePlan(drawn, NOW)

    // Act
    const after = resolvePlan(
      ImportPlan.drawFreshIds(drawn, () => 'drawn-again'),
      NOW
    )

    // Assert
    expect(
      [before, after].map((resolution) =>
        Option.map(resolvedOf(resolution, namedTyra).written, ({ id }) => id)
      )
    ).toEqual([Option.some('minted-1'), Option.some('drawn-again')])
  })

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
      [IncomingRecord.recordKeyOf(namedTyra)],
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
      [IncomingRecord.recordKeyOf(namedTyra)],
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
