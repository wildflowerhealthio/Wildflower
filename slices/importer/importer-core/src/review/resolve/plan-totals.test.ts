import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Record } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { tyraA } from '../../testing/import-plan.test-helpers.ts'
import * as PlanResolution from './plan-resolution.ts'
import * as PlanTotals from './plan-totals.ts'

/** Covers how plan totals hold their counts: every label present, and how many records they count. */

/** A count for each label, as a test draws them. */
const countsByLabelArbitrary = fc.record(
  Record.map(PlanTotals.ZERO_BY_LABEL, () => fc.nat({ max: 50 }))
)

describe('PlanTotals.ZERO_BY_LABEL', () => {
  it('should count zero under every label, in label order', () => {
    expect(Object.entries(PlanTotals.ZERO_BY_LABEL)).toEqual(
      PlanResolution.labels.map((label) => [label, 0])
    )
  })
})

describe('PlanTotals.makeCounts', () => {
  it('should hold every label’s count beside how many need a decision, and how many under each label do not', () => {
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

    // Act
    const counts = PlanTotals.makeCounts(created, {
      ...PlanTotals.ZERO_BY_LABEL,
      Open: 4,
      Update: 1,
    })

    // Assert
    expect(counts).toEqual({
      byLabel: created,
      needsDecision: 5,
      byLabelOutsideNeedsDecision: { ...created, Open: 0, Update: 1 },
    })
  })
})

describe('PlanTotals.recordsOf', () => {
  it('should count every record once, the sum of its labels’ counts', () => {
    fc.assert(
      fc.property(countsByLabelArbitrary, (byLabel) => {
        // Arrange
        const counts = PlanTotals.makeCounts(byLabel, PlanTotals.ZERO_BY_LABEL)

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
      { ...PlanTotals.ZERO_BY_LABEL, Create: 2 },
      PlanTotals.ZERO_BY_LABEL
    )
    const fileSet = PlanTotals.makeCounts(
      { ...PlanTotals.ZERO_BY_LABEL, Create: 1 },
      PlanTotals.ZERO_BY_LABEL
    )

    // Act
    const totals = PlanTotals.make(overall, [
      PlanTotals.makeFileSetCounts(tyraA.fileSetId, fileSet),
    ])

    // Assert
    expect(totals).toEqual({ overall, fileSets: [{ fileSetId: tyraA.fileSetId, counts: fileSet }] })
  })
})
