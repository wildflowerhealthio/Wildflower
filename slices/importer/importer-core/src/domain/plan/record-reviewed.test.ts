import { HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  detached,
  drBrown,
  drBrownWire,
  entryOf,
  reasonHoldingMatchesOf,
  prescription,
  samplePlan,
  storedBrown,
  storedTyra,
} from '../../testing/import-plan.test-helpers.ts'
import * as IncomingResource from '../records/incoming-resource.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'
import * as ImportPlan from './import-plan.ts'
import * as PlanEntry from './plan-entry.ts'
import * as RecordChoice from './record-choice.ts'
import * as RecordReviewed from './record-reviewed.ts'
import * as Suggestion from './suggestion.ts'

/**
 * Covers what can be asked of a record's review through a value that holds
 * it: what was suggested, the effective choice, whether the reviewer changed
 * it, whether the reviewer is asked about it, and the reviewer's edit and
 * the resource as reviewed.
 */

const prescriptionKey = RecordKeyed.keyOf(prescription)
const drBrownKey = RecordKeyed.keyOf(drBrown)

/** The entry of the record under `key` in `plan`. */
const entryUnder = (plan: ImportPlan.Type, key: RecordKey.Type): PlanEntry.Type =>
  Option.getOrThrow(ImportPlan.get(plan, key))

/** The sample plan's merge of Tyra into her server record, taking her gender. */
const tyraMerge = RecordChoice.MergeIntoExistingRecord({
  existing: storedTyra,
  fieldsTaken: HashSet.make('gender'),
})

/** A combination into the prescription's record, as one incoming record into another. */
const combineIntoPrescription = RecordChoice.CombineIntoIncomingRecord({
  nextConstituent: prescriptionKey,
})

describe('RecordReviewed.suggestedChoiceOf', () => {
  it('should give what each record was suggested, whatever the reviewer chose', () => {
    // Arrange
    const plan = ImportPlan.choose(samplePlan(), [prescriptionKey], RecordChoice.DontAdd())

    // Act
    const suggested = plan.entries.map(RecordReviewed.suggestedChoiceOf)

    // Assert
    expect(suggested).toEqual([
      Option.some(tyraMerge),
      Option.some(RecordChoice.SaveAsNewRecord()),
      Option.some(RecordChoice.mergeTakingNoField(storedBrown)),
    ])
  })
})

describe('RecordReviewed.effectiveChoiceOf, effectiveChoiceIfMergeIntoExisting, isUndecided, isCombinedIntoIncoming and nextConstituentOf', () => {
  it('should take the reviewer’s choice over the suggestion’s, leave a record neither chose for undecided, and say which incoming record one is combined into', () => {
    // Arrange — suggested a merge, the same then chosen not to add, a record left undecided, and the first combined into the prescription's record
    const [suggestedMerge] = samplePlan().entries
    if (suggestedMerge === undefined) throw new Error('The sample plan has three records')
    const entries = [
      suggestedMerge,
      PlanEntry.withChoice(suggestedMerge, RecordChoice.DontAdd()),
      entryOf([drBrown], (found) => Suggestion.make(Option.none(), reasonHoldingMatchesOf(found))),
      PlanEntry.withChoice(suggestedMerge, combineIntoPrescription),
    ]

    // Act
    const decided = entries.map((entry) => ({
      effectiveChoice: RecordReviewed.effectiveChoiceOf(entry),
      effectiveChoiceIfMergeIntoExisting: RecordReviewed.effectiveChoiceIfMergeIntoExisting(entry),
      isUndecided: RecordReviewed.isUndecided(entry),
      isCombinedIntoIncoming: RecordReviewed.isCombinedIntoIncoming(entry),
      nextConstituentOf: RecordReviewed.nextConstituentOf(entry),
    }))

    // Assert
    expect(decided).toEqual([
      {
        effectiveChoice: Option.some(tyraMerge),
        effectiveChoiceIfMergeIntoExisting: Option.some(tyraMerge),
        isUndecided: false,
        isCombinedIntoIncoming: false,
        nextConstituentOf: Option.none(),
      },
      {
        effectiveChoice: Option.some(RecordChoice.DontAdd()),
        effectiveChoiceIfMergeIntoExisting: Option.none(),
        isUndecided: false,
        isCombinedIntoIncoming: false,
        nextConstituentOf: Option.none(),
      },
      {
        effectiveChoice: Option.none(),
        effectiveChoiceIfMergeIntoExisting: Option.none(),
        isUndecided: true,
        isCombinedIntoIncoming: false,
        nextConstituentOf: Option.none(),
      },
      {
        effectiveChoice: Option.some(combineIntoPrescription),
        effectiveChoiceIfMergeIntoExisting: Option.none(),
        isUndecided: false,
        isCombinedIntoIncoming: true,
        nextConstituentOf: Option.some(prescriptionKey),
      },
    ])
  })
})

describe('RecordReviewed.isAskedOfReviewer', () => {
  it('should list a record under Needs a decision by its suggestion’s reason alone, chosen for or not', () => {
    // Arrange
    const plan = samplePlan()
    const chosen = ImportPlan.choose(plan, [drBrownKey], RecordChoice.SaveAsNewRecord())

    // Act
    const isAskedOfReviewer = [plan, chosen].map(({ entries }) =>
      entries.map(RecordReviewed.isAskedOfReviewer)
    )

    // Assert
    expect(isAskedOfReviewer).toEqual([
      [false, false, true],
      [false, false, true],
    ])
  })
})

describe('RecordReviewed.isChanged', () => {
  it('should mark a record changed when the reviewer chooses other than the suggestion', () => {
    // Arrange / Act
    const chosen = ImportPlan.choose(samplePlan(), [prescriptionKey], RecordChoice.DontAdd())

    // Assert
    expect(RecordReviewed.isChanged(entryUnder(chosen, prescriptionKey))).toBe(true)
  })

  it('should not mark a record changed when the reviewer chooses what was suggested', () => {
    // Arrange / Act
    const chosen = ImportPlan.choose(
      samplePlan(),
      [drBrownKey],
      RecordChoice.MergeIntoExistingRecord({ existing: storedBrown, fieldsTaken: HashSet.empty() })
    )

    // Assert
    expect(RecordReviewed.isChanged(entryUnder(chosen, drBrownKey))).toBe(false)
  })
})

describe('RecordReviewed.reviewedResourceOf, editIfAny and isEdited', () => {
  it('should be the reviewer’s edit when there is one, else the incoming resource', () => {
    // Arrange
    const unedited = entryUnder(samplePlan(), drBrownKey)
    const edit = detached({ ...drBrownWire, name: [{ text: 'Dr. J. Brown' }] })

    // Act
    const reviewed = [unedited, PlanEntry.withEdit(unedited, Option.some(edit))].map((entry) => ({
      resource: RecordReviewed.reviewedResourceOf(entry),
      edit: RecordReviewed.editIfAny(entry),
      isEdited: RecordReviewed.isEdited(entry),
    }))

    // Assert
    expect(reviewed).toEqual([
      { resource: IncomingResource.resourceOf(unedited), edit: Option.none(), isEdited: false },
      { resource: edit, edit: Option.some(edit), isEdited: true },
    ])
  })
})
