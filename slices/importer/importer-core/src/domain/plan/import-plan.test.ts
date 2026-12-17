import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { PlanResolution } from '../../review/index.ts'
import {
  afterSteps,
  drBrown,
  keyByBatchScopedKey,
  prescription,
  reviewerStepArbitrary,
  samplePlan,
  tyraA,
} from '../../testing/import-plan.test-helpers.ts'
import { resolutionOf } from '../../testing/resolve-plan.test-helpers.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'
import * as ImportPlan from './import-plan.ts'
import type * as PlanEntry from './plan-entry.ts'
import * as RecordChoice from './record-choice.ts'
import * as RecordReviewed from './record-reviewed.ts'

/**
 * Covers the plan's own transitions: reading a record by its key, the
 * reviewer's choice, a reset back to the suggestion, and an edit.
 */

const prescriptionKey = RecordKeyed.keyOf(prescription)
const drBrownKey = RecordKeyed.keyOf(drBrown)

/** The entry of the record under `key`, which the test's plan holds. */
const entryUnder = (plan: ImportPlan.Type, key: RecordKey.Type): PlanEntry.Type =>
  Option.getOrThrow(ImportPlan.get(plan, key))

/** The label of each record of `plan` once resolved, in plan order. */
const labelsOf = (plan: ImportPlan.Type): readonly string[] =>
  resolutionOf(plan).map(PlanResolution.labelOf)

describe('ImportPlan.get', () => {
  it('should read an entry by its record’s key, and nothing for a key the plan does not hold', () => {
    // Arrange
    const plan = samplePlan()

    // Act
    const found = ImportPlan.get(plan, RecordKeyed.keyOf(tyraA))
    const missing = ImportPlan.get(plan, keyByBatchScopedKey('nowhere'))

    // Assert
    expect({
      found: Option.map(found, ({ record }) => record.batchScopedKeys),
      missing: Option.isNone(missing),
    }).toEqual({ found: Option.some(['a.har/tyra', 'b.pdf/tyra']), missing: true })
  })
})

describe('ImportPlan.has', () => {
  it('should hold a record’s key, and not a key the plan has no entry for', () => {
    // Arrange
    const plan = samplePlan()

    // Act
    const held = ImportPlan.has(plan, RecordKeyed.keyOf(tyraA))
    const notHeld = ImportPlan.has(plan, keyByBatchScopedKey('nowhere'))

    // Assert
    expect({ held, notHeld }).toEqual({ held: true, notHeld: false })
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
      chosen.entries.map(({ chosen: choice }) => Option.map(choice, ({ _tag }) => _tag))
    ).toEqual([Option.none(), Option.some('DontAdd'), Option.none()])
  })

  it('should clear the reviewer’s choice on reset', () => {
    // Arrange
    const chosen = ImportPlan.choose(samplePlan(), [prescriptionKey], RecordChoice.DontAdd())

    // Act
    const reset = ImportPlan.reset(chosen, [prescriptionKey])

    // Assert
    expect(Option.isNone(entryUnder(reset, prescriptionKey).chosen)).toBe(true)
  })

  it('should set and clear the edit of one entry', () => {
    // Arrange
    const plan = samplePlan()

    // Act
    const edited = ImportPlan.setEdit(plan, drBrownKey, Option.some(drBrown.resource))
    const cleared = ImportPlan.setEdit(edited, drBrownKey, Option.none())

    // Assert
    expect({
      edited: Option.isSome(entryUnder(edited, drBrownKey).edit),
      cleared: Option.isNone(entryUnder(cleared, drBrownKey).edit),
    }).toEqual({ edited: true, cleared: true })
  })
})

describe('ImportPlan.choose and reset, an edit', () => {
  it('should remove the edit of a record when they move where its edit starts', () => {
    // Arrange
    const edited = ImportPlan.setEdit(samplePlan(), drBrownKey, Option.some(drBrown.resource))

    // Act
    const chosen = ImportPlan.choose(edited, [drBrownKey, prescriptionKey], RecordChoice.DontAdd())
    const reset = ImportPlan.reset(
      ImportPlan.setEdit(chosen, drBrownKey, Option.some(drBrown.resource)),
      [drBrownKey]
    )

    // Assert
    expect([chosen, reset].map((plan) => entryUnder(plan, drBrownKey).edit)).toEqual([
      Option.none(),
      Option.none(),
    ])
  })
})

describe('ImportPlan.keysWithEditRemoved', () => {
  it('should give the key of each record whose edit a change removes, and none of one whose edit it keeps', () => {
    // Arrange — Dr. Brown and the prescription edited; Don't add moves where Dr. Brown's edit starts, not the prescription's
    const before = ImportPlan.setEdit(
      ImportPlan.setEdit(samplePlan(), drBrownKey, Option.some(drBrown.resource)),
      prescriptionKey,
      Option.some(prescription.resource)
    )
    const after = ImportPlan.choose(before, [drBrownKey, prescriptionKey], RecordChoice.DontAdd())

    // Act
    const removed = ImportPlan.keysWithEditRemoved({ before, after })

    // Assert
    expect(removed).toEqual([drBrownKey])
  })
})

describe('ImportPlan properties', () => {
  it('should restore every suggestion when each entry is reset after the reviewer’s choices', () => {
    fc.assert(
      fc.property(fc.array(reviewerStepArbitrary), (steps) => {
        // Arrange
        const suggested = samplePlan()
        const reviewed = afterSteps(suggested, steps)

        // Act
        const reset = ImportPlan.reset(reviewed, reviewed.entries.map(RecordKeyed.keyOf))

        // Assert
        expect(
          reset.entries.every(
            (entry, index) =>
              Option.isNone(entry.chosen) &&
              !RecordReviewed.isChanged(entry) &&
              Option.exists(Arr.get(suggested.entries, index), (suggestedEntry) =>
                RecordKeyed.sameKey(entry, suggestedEntry)
              )
          )
        ).toBe(true)
        expect(labelsOf(reset)).toEqual(labelsOf(suggested))
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

describe('ImportPlan, its memos', () => {
  it('should share its differences and contributions memos with every copy its transitions make', () => {
    // Arrange
    const plan = samplePlan()
    const tyraKey = RecordKeyed.keyOf(tyraA)

    // Act
    const plans = [
      ImportPlan.choose(plan, [tyraKey], RecordChoice.DontAdd()),
      ImportPlan.reset(plan, [tyraKey]),
      ImportPlan.setEdit(plan, tyraKey, Option.none()),
      ImportPlan.withEntries(plan, plan.entries),
    ]

    // Assert
    expect(
      plans.map(({ differencesMemo, contributionsMemo }) => ({
        differencesMemo: differencesMemo === plan.differencesMemo,
        contributionsMemo: contributionsMemo === plan.contributionsMemo,
      }))
    ).toEqual(Arr.replicate({ differencesMemo: true, contributionsMemo: true }, plans.length))
  })
})
