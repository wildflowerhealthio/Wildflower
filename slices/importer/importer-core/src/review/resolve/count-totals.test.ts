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
  fromLab,
  fromPharmacy,
  storedTyra,
  withCombination,
} from '../../testing/combined-records.test-helpers.ts'
import {
  afterSteps,
  fileSetRecordOf,
  fileSetIdOf,
  fuzzyMatches,
  detached,
  drBrown,
  NAMES,
  prescription,
  reviewerStepArbitrary,
  samplePlan,
  serverHolding,
  stored,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { planOf, planWith, resolutionOf } from '../../testing/resolve-plan.test-helpers.ts'
import { countTotals } from './count-totals.ts'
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
          CombinedIntoUndecidedRecord: 0,
          Open: 0,
          Unneeded: 0,
        },
        needsDecision: 1,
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
              CombinedIntoUndecidedRecord: 0,
              Open: 0,
              Unneeded: 0,
            },
            needsDecision: 1,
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
              CombinedIntoUndecidedRecord: 0,
              Open: 0,
              Unneeded: 0,
            },
            needsDecision: 0,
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
      CombinedIntoUndecidedRecord: 0,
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

describe('countTotals, records combined with an undecided record', () => {
  it('should count the other constituent of an undecided record as combined into it, and only the terminal one as open, in each file and overall', () => {
    // Arrange — the server holds a Patient the lab's Tyra may be, so she is asked of the reviewer
    const plan = withCombination(
      planOf(
        [fromLab, fromPharmacy],
        serverHolding([[RecordKeyed.keyOf(fromLab), fuzzyMatches([storedTyra, 'possible'])]])
      ),
      fromPharmacy,
      fromLab
    )

    // Act
    const totals = countTotals(resolutionOf(plan))

    // Assert — one decision, as the plan waits on it; each file's parts add up to its records
    const openAndCombined = ({ byLabel }: PlanTotals.Counts): readonly number[] => [
      byLabel.Open,
      byLabel.CombinedIntoUndecidedRecord,
      PlanTotals.recordsOf({ byLabel, needsDecision: 0 }),
    ]
    expect({
      keysToDecide: ImportPlan.keysToDecide(plan),
      overall: openAndCombined(totals.overall),
      fileSets: totals.fileSets.map(({ counts }) => openAndCombined(counts)),
    }).toEqual({
      keysToDecide: [RecordKeyed.keyOf(fromLab)],
      overall: [1, 1, 2],
      fileSets: [
        [1, 0, 1],
        [0, 1, 1],
      ],
    })
  })
})
