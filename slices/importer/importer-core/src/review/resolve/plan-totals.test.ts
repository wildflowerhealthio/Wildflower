import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Record } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { tyraA } from '../../testing/import-plan.test-helpers.ts'
import * as PlanResolution from './plan-resolution.ts'
import * as PlanTotals from './plan-totals.ts'

/** Covers how plan totals hold their counts: every label present, and how many records they count. */

/** A count for each label, as a test draws them. */
const countsByLabelArbitrary = fc.record(
  Record.fromIterableWith(PlanResolution.labels, (label) => [label, fc.nat({ max: 50 })] as const)
)

describe('PlanTotals.makeCounts', () => {
  it('should hold every label’s count, in label order, beside how many need a decision', () => {
    // Arrange
    const created = {
      Create: 3,
      Update: 2,
      CombinedIntoNewRecord: 2,
      LinkToExisting: 0,
      DontAdd: 1,
      Open: 4,
      Unneeded: 1,
    }

    const none = Record.map(created, () => 0)

    // Act
    const counts = PlanTotals.makeCounts(
      (label) => created[label],
      (label) => ({ ...none, Open: 4, Update: 1 })[label]
    )

    // Assert
    expect(counts).toEqual({
      byLabel: created,
      needsDecision: 5,
      byLabelOutsideNeedsDecision: { ...created, Open: 0, Update: 1 },
    })
    expect(Object.keys(counts.byLabel)).toEqual([...PlanResolution.labels])
  })
})

describe('PlanTotals.recordsOf', () => {
  it('should count every record once, the sum of its labels’ counts', () => {
    fc.assert(
      fc.property(countsByLabelArbitrary, (byLabel) => {
        // Arrange
        const counts = PlanTotals.makeCounts(
          (label) => byLabel[label],
          () => 0
        )

        // Act
        const records = PlanTotals.recordsOf(counts)

        // Assert
        expect(records).toBe(PlanResolution.labels.reduce((sum, label) => sum + byLabel[label], 0))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('PlanTotals.make and makeFileSetCounts', () => {
  it('should hold the overall counts beside each file set’s line, its file set’s id and its counts', () => {
    // Arrange
    const overall = PlanTotals.makeCounts(
      (label) => (label === 'Create' ? 2 : 0),
      () => 0
    )
    const fileSet = PlanTotals.makeCounts(
      (label) => (label === 'Create' ? 1 : 0),
      () => 0
    )

    // Act
    const totals = PlanTotals.make(overall, [
      PlanTotals.makeFileSetCounts(tyraA.fileSetId, fileSet),
    ])

    // Assert
    expect(totals).toEqual({ overall, fileSets: [{ fileSetId: tyraA.fileSetId, counts: fileSet }] })
  })
})
