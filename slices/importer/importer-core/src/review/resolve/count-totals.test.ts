import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { HashSet } from 'effect'
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'

import * as ImportPlan from '../../domain/plan/import-plan.ts'
import * as RecordChoice from '../../domain/plan/record-choice.ts'
import * as PlacedResource from '../../domain/records/placed-resource.ts'
import {
  afterSteps,
  copyOf,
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
      fileSets: totals.fileSets.map(({ origin, counts }) => [
        origin.pickedFiles[0].fileName,
        counts,
      ]),
    }).toEqual({
      overall: {
        byLabel: { Create: 1, Update: 2, LinkToExisting: 0, DontAdd: 0, Open: 0, Unneeded: 0 },
        needsDecision: 1,
      },
      fileSets: [
        [
          'a.har',
          {
            byLabel: { Create: 1, Update: 2, LinkToExisting: 0, DontAdd: 0, Open: 0, Unneeded: 0 },
            needsDecision: 1,
          },
        ],
        [
          'b.pdf',
          {
            byLabel: { Create: 0, Update: 1, LinkToExisting: 0, DontAdd: 0, Open: 0, Unneeded: 0 },
            needsDecision: 0,
          },
        ],
      ],
    })
  })

  it('should count a record once in each file set that brings it, however many copies it brings, the sets in the order they first bring one', () => {
    // Arrange — Tyra from b.pdf, then twice from a.har, a decoded copy and a placeholder
    const tyraFrom = (fileName: string, isPlaceholder: boolean): PlacedResource.Type =>
      copyOf(detached(tyraWire('tyra')), isPlaceholder ? 'rx-1#placeholder' : 'tyra', fileName, {
        isPlaceholder,
      })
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
      totals.fileSets.map(({ origin, counts }) => [
        origin.pickedFiles[0].fileName,
        PlanTotals.recordsOf(counts),
      ])
    ).toEqual([
      ['b.pdf', 1],
      ['a.har', 2],
    ])
  })

  it('should count a record its choice would link that nothing written names as unneeded, and a label no record has as zero', () => {
    // Arrange
    const plan = ImportPlan.choose(
      samplePlan(),
      [PlacedResource.recordKeyOf(prescription)],
      RecordChoice.DontAdd()
    )

    // Act
    const { overall } = countTotals(resolutionOf(plan))

    // Assert
    expect(overall.byLabel).toEqual({
      Create: 0,
      Update: 1,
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

  it('should count a placeholder that links to a server record and adds nothing under LinkToExisting, though nothing written names it', () => {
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
})
