import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, HashSet } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  FileSetMember,
  ImportPlan,
  type FileSetRecord,
  RecordChoice,
  RecordKeyed,
  OnePerRecord,
} from '../../domain/index.ts'
import {
  afterSteps,
  fileSetRecordOf,
  fileSetIdOf,
  detached,
  drBrown,
  NAMES,
  prescription,
  reviewerStepArbitrary,
  samplePlan,
  stored,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { planWith, resolutionOf } from '../../testing/resolve-plan.test-helpers.ts'
import { countTotals } from './count-totals.ts'
import {
  afterAnswerStep,
  afterPlanStep,
  answerStepArbitrary,
  generatedImportArbitrary,
  generatedPlanAskingOf,
  planStepArbitrary,
} from './generated-import.test-helpers.ts'
import * as PlanTotals from './plan-totals.ts'

/**
 * Covers what counts where in a resolved plan: each label overall and per
 * file set, a record nothing written names as unneeded, and the records that
 * need a decision.
 */

describe('countTotals', () => {
  it('should count every record under its label overall and each file set the records it brought', () => {
    // Arrange
    const plan = samplePlan()

    // Act
    const totals = countTotals(resolutionOf(plan))

    // Assert
    expect({
      overall: totals.overall,
      fileSets: totals.fileSets.map(({ fileSetId, counts }) => [fileSetId, counts]),
    }).toEqual({
      overall: {
        byLabel: {
          Create: 1,
          Update: 2,
          CombinedIntoNewRecord: 0,
          LinkToExisting: 0,
          DontAdd: 0,
          Open: 0,
          Unneeded: 0,
        },
        needsDecision: 1,
        byLabelOutsideNeedsDecision: {
          Create: 1,
          Update: 1,
          CombinedIntoNewRecord: 0,
          LinkToExisting: 0,
          DontAdd: 0,
          Open: 0,
          Unneeded: 0,
        },
      },
      fileSets: [
        [
          fileSetIdOf('a.har'),
          {
            byLabel: {
              Create: 1,
              Update: 2,
              CombinedIntoNewRecord: 0,
              LinkToExisting: 0,
              DontAdd: 0,
              Open: 0,
              Unneeded: 0,
            },
            needsDecision: 1,
            byLabelOutsideNeedsDecision: {
              Create: 1,
              Update: 1,
              CombinedIntoNewRecord: 0,
              LinkToExisting: 0,
              DontAdd: 0,
              Open: 0,
              Unneeded: 0,
            },
          },
        ],
        [
          fileSetIdOf('b.pdf'),
          {
            byLabel: {
              Create: 0,
              Update: 1,
              CombinedIntoNewRecord: 0,
              LinkToExisting: 0,
              DontAdd: 0,
              Open: 0,
              Unneeded: 0,
            },
            needsDecision: 0,
            byLabelOutsideNeedsDecision: {
              Create: 0,
              Update: 1,
              CombinedIntoNewRecord: 0,
              LinkToExisting: 0,
              DontAdd: 0,
              Open: 0,
              Unneeded: 0,
            },
          },
        ],
      ],
    })
  })

  it('should count a record once in each file set that brings it, however many file-set records of it the set brings, the sets in the order they first bring one', () => {
    // Arrange — Tyra from b.pdf, then twice from a.har, a decoded file-set record and an implied file-set record
    const tyraFrom = (fileName: string, isImplied: boolean): FileSetRecord.Type =>
      fileSetRecordOf(
        detached(tyraWire('tyra')),
        isImplied ? 'rx-1#placeholder' : 'tyra',
        fileName,
        {
          isImplied,
        }
      )
    const plan = planWith([
      tyraFrom('b.pdf', false),
      tyraFrom('a.har', true),
      tyraFrom('a.har', false),
      prescription,
    ])

    // Act
    const totals = countTotals(resolutionOf(plan))

    // Assert
    expect(
      totals.fileSets.map(({ fileSetId, counts }) => [fileSetId, PlanTotals.recordsOf(counts)])
    ).toEqual([
      [fileSetIdOf('b.pdf'), 1],
      [fileSetIdOf('a.har'), 2],
    ])
  })

  it('should count a record its choice would link that nothing written names as unneeded, and a label no record has as zero', () => {
    // Arrange
    const plan = ImportPlan.choose(
      samplePlan(),
      [RecordKeyed.keyOf(prescription)],
      RecordChoice.DontAdd()
    )

    // Act
    const { overall } = countTotals(resolutionOf(plan))

    // Assert
    expect(overall.byLabel).toEqual({
      Create: 0,
      Update: 1,
      CombinedIntoNewRecord: 0,
      LinkToExisting: 0,
      DontAdd: 1,
      Open: 0,
      Unneeded: 1,
    })
  })

  it('should count a record saved as new that nothing written names as unneeded, never as created', () => {
    // Arrange
    const plan = planWith([prescription, drBrown], [[prescription, RecordChoice.DontAdd()]])

    // Act
    const { overall } = countTotals(resolutionOf(plan))

    // Assert
    expect(overall.byLabel).toMatchObject({ Create: 0, DontAdd: 1, Unneeded: 1 })
  })

  it('should count an implied record that links to a server record and adds nothing under LinkToExisting, though nothing written names it', () => {
    // Arrange
    const storedBrownCarryingHisName = stored({
      resourceType: 'Practitioner',
      id: 'pr-2',
      identifier: [{ system: NAMES, value: 'Dr. Brown' }],
      name: [{ text: 'Dr. Brown' }],
    })
    const plan = planWith(
      [prescription, drBrown],
      [
        [prescription, RecordChoice.DontAdd()],
        [
          drBrown,
          RecordChoice.MergeIntoExistingRecord({
            existing: storedBrownCarryingHisName,
            fieldsTaken: HashSet.empty(),
          }),
        ],
      ]
    )

    // Act
    const { overall } = countTotals(resolutionOf(plan))

    // Assert
    expect(overall.byLabel).toMatchObject({ LinkToExisting: 1, DontAdd: 1, Unneeded: 0 })
  })

  it('should count every record once overall, whatever the reviewer chooses', () => {
    fc.assert(
      fc.property(fc.array(reviewerStepArbitrary), (steps) => {
        // Arrange
        const plan = afterSteps(samplePlan(), steps)

        // Act
        const { overall } = countTotals(resolutionOf(plan))

        // Assert
        expect(PlanTotals.recordsOf(overall)).toBe(plan.entries.length)
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should count no open or combined record outside Needs a decision, whatever the reviewer chooses and answers', () => {
    fc.assert(
      fc.property(
        generatedImportArbitrary,
        fc.array(
          fc.oneof(
            answerStepArbitrary.map((step) => ({ _tag: 'Answer' as const, step })),
            planStepArbitrary
              .filter(({ change }) => change !== 'combineIncoming')
              .map((step) => ({ _tag: 'Plan' as const, step }))
          ),
          { maxLength: 12 }
        ),
        (generated, steps) => {
          // Arrange
          const plans = Arr.scan(steps, generatedPlanAskingOf(generated), (plan, { _tag, step }) =>
            _tag === 'Answer' ? afterAnswerStep(plan, step) : afterPlanStep(plan, step)
          )

          // Act
          const outside = plans.map(
            (plan) => countTotals(resolutionOf(plan)).overall.byLabelOutsideNeedsDecision
          )

          // Assert
          expect(
            outside.filter(({ Open, CombinedIntoNewRecord }) => Open + CombinedIntoNewRecord > 0)
          ).toEqual([])
        }
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should count in each file set the records that are members of it, whatever the reviewer chooses', () => {
    fc.assert(
      fc.property(fc.array(reviewerStepArbitrary), (steps) => {
        // Arrange
        const resolution = resolutionOf(afterSteps(samplePlan(), steps))
        const resolvedInPlanOrder = OnePerRecord.inOrder(resolution)
        const fileSetIds = Arr.dedupe(resolvedInPlanOrder.flatMap(FileSetMember.memberOf))

        // Act
        const { fileSets } = countTotals(resolution)

        // Assert
        expect(
          fileSets.map(({ fileSetId, counts }) => [fileSetId, PlanTotals.recordsOf(counts)])
        ).toEqual(
          fileSetIds.map((fileSetId) => [
            fileSetId,
            resolvedInPlanOrder.filter((resolved) =>
              FileSetMember.memberOf(resolved).includes(fileSetId)
            ).length,
          ])
        )
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})
