import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, Equal, Option } from 'effect'
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'

import * as PlacedResource from '../3-place/placed-resource.ts'
import { groupPlacedResources, type RecordKey } from '../4-group/index.ts'
import { MatchedRecord } from '../5-match/index.ts'
import * as Suggestion from '../6-suggest/suggestion.ts'
import * as DifferencesMemo from '../merging/differences-of/differences-memo.ts'
import {
  afterSteps,
  drBrown,
  keyByImporterAssignedKey,
  prescription,
  reviewerStepArbitrary,
  samplePlan,
  storedTyra,
  tyraA,
  tyraRecord,
} from './import-plan.test-helpers.ts'
import * as ImportPlan from './import-plan.ts'
import * as PlannedRecord from './planned-record.ts'
import * as RecordChoice from './record-choice.ts'

/**
 * Covers the plan's own transitions: reading a record by its key, the
 * reviewer's choice, a reset back to the suggestion, and an edit.
 */

const prescriptionKey = PlacedResource.recordKeyOf(prescription)
const drBrownKey = PlacedResource.recordKeyOf(drBrown)

/** The record under `key`, which the test's plan holds. */
const recordOf = (plan: ImportPlan.Type, key: RecordKey.Type): PlannedRecord.Type =>
  Option.getOrThrow(ImportPlan.get(plan, key))

describe('ImportPlan.get', () => {
  it('should read a record by its key, and nothing for a key the plan does not hold', () => {
    // Arrange
    const plan = samplePlan()

    // Act
    const found = ImportPlan.get(plan, PlacedResource.recordKeyOf(tyraA))
    const missing = ImportPlan.get(plan, keyByImporterAssignedKey('nowhere'))

    // Assert
    expect({
      found: Option.map(found, ({ record }) => record.importerAssignedKeys),
      missing: Option.isNone(missing),
    }).toEqual({ found: Option.some(['a.har/tyra', 'b.pdf/tyra']), missing: true })
  })
})

describe('ImportPlan.choose, reset and setEdit', () => {
  it('should set the reviewer’s choice on the records under the keys given, and no other', () => {
    // Arrange
    const plan = samplePlan()

    // Act
    const chosen = ImportPlan.choose(plan, [prescriptionKey], RecordChoice.DontAdd())

    // Assert
    expect(
      chosen.records.map(({ chosen: choice }) => Option.map(choice, ({ _tag }) => _tag))
    ).toEqual([Option.none(), Option.some('DontAdd'), Option.none()])
  })

  it('should clear the reviewer’s choice on reset', () => {
    // Arrange
    const chosen = ImportPlan.choose(samplePlan(), [prescriptionKey], RecordChoice.DontAdd())

    // Act
    const reset = ImportPlan.reset(chosen, [prescriptionKey])

    // Assert
    expect(Option.isNone(recordOf(reset, prescriptionKey).chosen)).toBe(true)
  })

  it('should set and clear the edit of one record', () => {
    // Arrange
    const plan = samplePlan()

    // Act
    const edited = ImportPlan.setEdit(plan, drBrownKey, Option.some(drBrown.resource))
    const cleared = ImportPlan.setEdit(edited, drBrownKey, Option.none())

    // Assert
    expect({
      edited: Option.isSome(recordOf(edited, drBrownKey).edit),
      cleared: Option.isNone(recordOf(cleared, drBrownKey).edit),
    }).toEqual({ edited: true, cleared: true })
  })
})

describe('ImportPlan properties', () => {
  it('should restore every suggestion when each record is reset after the reviewer’s choices', () => {
    fc.assert(
      fc.property(fc.array(reviewerStepArbitrary), (steps) => {
        // Arrange
        const suggested = samplePlan()
        const reviewed = afterSteps(suggested, steps)

        // Act
        const reset = ImportPlan.reset(
          reviewed,
          reviewed.records.map(({ record }) => record.key)
        )

        // Assert
        expect(
          reset.records.every(
            (planned, index) =>
              Option.isNone(planned.chosen) &&
              !PlannedRecord.isChanged(planned) &&
              Equal.equals(planned.record.key, suggested.records[index]?.record.key) &&
              PlannedRecord.labelOf(planned) ===
                PlannedRecord.labelOf(suggested.records[index] ?? planned)
          )
        ).toBe(true)
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

describe('ImportPlan, its differences memo', () => {
  it('should share one differences memo between a plan and every copy its transitions make', () => {
    // Arrange
    const plan = samplePlan()
    const tyraKey = PlacedResource.recordKeyOf(tyraA)

    // Act
    const copies = [
      ImportPlan.choose(plan, [tyraKey], RecordChoice.DontAdd()),
      ImportPlan.reset(plan, [tyraKey]),
      ImportPlan.setEdit(plan, tyraKey, Option.none()),
      ImportPlan.withRecords(plan, plan.records),
    ]

    // Assert
    expect(copies.map(({ differencesMemo }) => differencesMemo === plan.differencesMemo)).toEqual([
      true,
      true,
      true,
      true,
    ])
  })
})

describe('ImportPlan.freshIdOf', () => {
  /** Tyra's record with a server record under her derived id, suggested new, in a plan of her alone. */
  const planOfTyraOverServerRecord = (): ImportPlan.Type => {
    const tyra = PlannedRecord.make(
      MatchedRecord.make({
        record: tyraRecord,
        candidates: [],
        serverRecordUnderDerivedId: Option.some(storedTyra),
      }),
      Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
    )
    return ImportPlan.make({
      records: [tyra],
      differencesMemo: DifferencesMemo.of([tyra]),
      recordReferences: groupPlacedResources([tyraA]).recordReferences,
      matchedExternalReferences: [],
    })
  }

  it('should read the fresh id drawn for a record over a server record, and throw when none was drawn', () => {
    // Arrange
    const undrawn = planOfTyraOverServerRecord()
    const drawn = ImportPlan.drawFreshIds(undrawn, () => 'fresh-1')
    const planned = Option.getOrThrow(Arr.head(undrawn.records))

    // Act / Assert
    expect(ImportPlan.freshIdOf(drawn, planned)).toBe('fresh-1')
    expect(() => ImportPlan.freshIdOf(undrawn, planned)).toThrow('The plan holds no fresh id for')
  })
})
