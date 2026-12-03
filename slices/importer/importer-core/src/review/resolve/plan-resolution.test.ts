import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type * as PlanEntry from '../../domain/plan/plan-entry.ts'
import * as IncomingRecord from '../../domain/records/incoming-record.ts'
import { samplePlan, stored, tyraWire } from '../../testing/import-plan.test-helpers.ts'
import * as PlanResolution from './plan-resolution.ts'

/**
 * Covers a resolved record's label: its choice's, a record that merges into a
 * server record's by whether anything is written for it, or `Unneeded`,
 * which writes nothing.
 */

describe('PlanResolution.makeRecord and makeUnneededRecord', () => {
  it('should label a record by its choice, or as unneeded with nothing written', () => {
    // Arrange
    const { entries } = samplePlan()

    // Act
    const resolved = entries.map((entry) => {
      const facts = {
        entry,
        id: Option.some('x'),
        resolved: IncomingRecord.resourceOf(entry.record),
      }
      return [
        PlanResolution.makeRecord(facts, Option.none()).label,
        PlanResolution.makeUnneededRecord(facts),
      ] as const
    })

    // Assert
    expect(
      resolved.map(([label, unneeded]) => [label, unneeded.label, Option.isNone(unneeded.written)])
    ).toEqual([
      ['LinkToExisting', 'Unneeded', true],
      ['Create', 'Unneeded', true],
      ['LinkToExisting', 'Unneeded', true],
    ])
  })

  it('should label a record that merges into a server record Update when something is written for it, whatever its choice takes, and LinkToExisting when nothing is', () => {
    // Arrange
    const [tyra, , drBrown] = samplePlan().entries
    if (tyra === undefined || drBrown === undefined)
      throw new Error('The sample plan has three records')
    const factsOf = (entry: PlanEntry.Type): PlanResolution.LandedRecord => ({
      entry,
      id: Option.some('x'),
      resolved: IncomingRecord.resourceOf(entry.record),
    })
    const written = Option.some(stored({ ...tyraWire('tyra'), id: 'p-1' }))

    // Act
    const labels = [tyra, drBrown].flatMap((entry) => [
      PlanResolution.makeRecord(factsOf(entry), written).label,
      PlanResolution.makeRecord(factsOf(entry), Option.none()).label,
    ])

    // Assert
    expect(labels).toEqual(['Update', 'LinkToExisting', 'Update', 'LinkToExisting'])
  })

  it('should list every label of a choice, then Unneeded', () => {
    // Arrange / Act
    const { labels } = PlanResolution

    // Assert
    expect(labels).toEqual(['Create', 'Update', 'LinkToExisting', 'DontAdd', 'Open', 'Unneeded'])
  })
})
