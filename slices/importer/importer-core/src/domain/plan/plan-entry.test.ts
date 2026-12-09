import { HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  detached,
  drBrown,
  drBrownWire,
  entryOf,
  prescription,
  samplePlan,
  storedBrown,
} from '../../testing/import-plan.test-helpers.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import * as PlacedResource from '../records/placed-resource.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as ImportPlan from './import-plan.ts'
import * as PlanEntry from './plan-entry.ts'
import * as RecordChoice from './record-choice.ts'
import * as Suggestion from './suggestion.ts'

/**
 * Covers what a plan entry says of itself: its effective choice, its
 * label, whether it needs a decision, and whether the reviewer changed it.
 */

const prescriptionKey = PlacedResource.recordKeyOf(prescription)
const drBrownKey = PlacedResource.recordKeyOf(drBrown)

/** The entry of the record under `key` in `plan`. */
const entryUnder = (plan: ImportPlan.Type, key: RecordKey.Type): PlanEntry.Type =>
  Option.getOrThrow(ImportPlan.get(plan, key))

describe('PlanEntry.labelOf', () => {
  it('should label each suggested entry by its effective choice', () => {
    // Arrange / Act
    const labels = samplePlan().entries.map(PlanEntry.labelOf)

    // Assert
    expect(labels).toEqual(['Update', 'Create', 'LinkToExisting'])
  })

  it('should label a record the reviewer does not add DontAdd', () => {
    // Arrange / Act
    const chosen = ImportPlan.choose(samplePlan(), [prescriptionKey], RecordChoice.DontAdd())

    // Assert
    expect(PlanEntry.labelOf(entryUnder(chosen, prescriptionKey))).toBe('DontAdd')
  })

  it('should label a linking entry Update once it is edited', () => {
    // Arrange / Act
    const edited = ImportPlan.setEdit(samplePlan(), drBrownKey, Option.some(drBrown.resource))

    // Assert
    expect(PlanEntry.labelOf(entryUnder(edited, drBrownKey))).toBe('Update')
  })

  it('should label an entry whose choice is undecided Open', () => {
    // Arrange
    const undecided = entryOf(
      [drBrown],
      Suggestion.make(Option.none(), Suggestion.NameMatchReferenced())
    )

    // Act
    const label = PlanEntry.labelOf(undecided)

    // Assert
    expect(label).toBe('Open')
  })
})

describe('PlanEntry.needsDecision', () => {
  it('should list an entry under Needs a decision by its suggestion’s reason alone', () => {
    // Arrange / Act
    const needsDecision = samplePlan().entries.map(PlanEntry.needsDecision)

    // Assert
    expect(needsDecision).toEqual([false, false, true])
  })
})

describe('PlanEntry.isChanged', () => {
  it('should mark an entry changed when the reviewer chooses other than the suggestion', () => {
    // Arrange / Act
    const chosen = ImportPlan.choose(samplePlan(), [prescriptionKey], RecordChoice.DontAdd())

    // Assert
    expect(PlanEntry.isChanged(entryUnder(chosen, prescriptionKey))).toBe(true)
  })

  it('should not mark an entry changed when the reviewer chooses what was suggested', () => {
    // Arrange / Act
    const chosen = ImportPlan.choose(
      samplePlan(),
      [drBrownKey],
      RecordChoice.MergeIntoExistingRecord({ existing: storedBrown, fieldsTaken: HashSet.empty() })
    )

    // Assert
    expect(PlanEntry.isChanged(entryUnder(chosen, drBrownKey))).toBe(false)
  })
})

describe('PlanEntry.withChoice, withChoiceCleared and withEdit', () => {
  it('should set the reviewer’s choice over the suggestion, and clear it back to the suggestion', () => {
    // Arrange
    const suggested = entryUnder(samplePlan(), prescriptionKey)

    // Act
    const chosen = PlanEntry.withChoice(suggested, RecordChoice.DontAdd())
    const cleared = PlanEntry.withChoiceCleared(chosen)

    // Assert
    expect([PlanEntry.effectiveChoice(chosen), PlanEntry.effectiveChoice(cleared)]).toEqual([
      Option.some(RecordChoice.DontAdd()),
      suggested.suggestion.choice,
    ])
    expect(cleared).toEqual(suggested)
  })

  it('should set the reviewer’s edit, and clear it by none, leaving the choice alone', () => {
    // Arrange
    const chosen = PlanEntry.withChoice(
      entryUnder(samplePlan(), drBrownKey),
      RecordChoice.SaveAsNewRecord()
    )

    // Act
    const edited = PlanEntry.withEdit(chosen, Option.some(drBrown.resource))
    const unedited = PlanEntry.withEdit(edited, Option.none())

    // Assert
    expect([edited.edit, edited.chosen]).toEqual([Option.some(drBrown.resource), chosen.chosen])
    expect(unedited).toEqual(chosen)
  })
})

describe('PlanEntry.reviewedResourceOf', () => {
  it('should be the reviewer’s edit when there is one, else the record’s resource', () => {
    // Arrange
    const suggested = entryUnder(samplePlan(), drBrownKey)
    const edit = detached({ ...drBrownWire, name: [{ text: 'Dr. J. Brown' }] })

    // Act
    const reviewed = [suggested, PlanEntry.withEdit(suggested, Option.some(edit))].map(
      PlanEntry.reviewedResourceOf
    )

    // Assert
    expect(reviewed).toEqual([IncomingRecord.resourceOf(suggested.record), edit])
  })
})

describe('PlanEntry, an edit when the choice changes', () => {
  /** Dr. Brown's entry as suggested, edited. */
  const editedBrown = (): PlanEntry.Type =>
    PlanEntry.withEdit(entryUnder(samplePlan(), drBrownKey), Option.some(drBrown.resource))

  it('should remove the edit when a choice changes the effective choice, and keep it when it does not', () => {
    // Arrange
    const edited = editedBrown()
    const suggestedChoice = Option.getOrThrow(PlanEntry.effectiveChoice(edited))

    // Act
    const changed = PlanEntry.withChoice(edited, RecordChoice.DontAdd())
    const same = PlanEntry.withChoice(edited, suggestedChoice)

    // Assert
    expect([changed.edit, same.edit]).toEqual([Option.none(), edited.edit])
  })

  it('should keep the edit of a merge when the choice merges into the same existing record, whatever fields it takes', () => {
    // Arrange — Dr. Brown merged into his stored record, taking no field, then edited
    const chosenThenEdited = PlanEntry.withEdit(
      PlanEntry.withChoice(
        entryUnder(samplePlan(), drBrownKey),
        RecordChoice.mergeTakingNoField(storedBrown)
      ),
      Option.some(drBrown.resource)
    )

    // Act
    const takingAField = PlanEntry.withChoice(
      chosenThenEdited,
      RecordChoice.MergeIntoExistingRecord({
        existing: storedBrown,
        fieldsTaken: HashSet.make('gender'),
      })
    )

    // Assert
    expect(takingAField.edit).toEqual(chosenThenEdited.edit)
  })

  it('should remove the edit when a reset changes the effective choice, and keep it when it does not', () => {
    // Arrange
    const chosenThenEdited = PlanEntry.withEdit(
      PlanEntry.withChoice(entryUnder(samplePlan(), drBrownKey), RecordChoice.DontAdd()),
      Option.some(drBrown.resource)
    )

    // Act
    const reset = PlanEntry.withChoiceCleared(chosenThenEdited)
    const resetUnchosen = PlanEntry.withChoiceCleared(editedBrown())

    // Assert
    expect([reset.edit, resetUnchosen.edit]).toEqual([Option.none(), Option.some(drBrown.resource)])
  })

  it('should count the edits a change removes, and none of an entry it leaves its choice', () => {
    // Arrange — one edited entry the change moves, one it leaves as chosen, one not edited
    const edited = editedBrown()
    const alreadyNotAdded = PlanEntry.withEdit(
      PlanEntry.withChoice(entryUnder(samplePlan(), drBrownKey), RecordChoice.DontAdd()),
      Option.some(drBrown.resource)
    )
    const unedited = entryUnder(samplePlan(), prescriptionKey)

    // Act
    const editsRemoved = PlanEntry.editsRemovedBy([edited, alreadyNotAdded, unedited], (entry) =>
      PlanEntry.withChoice(entry, RecordChoice.DontAdd())
    )

    // Assert
    expect(editsRemoved).toBe(1)
  })
})
