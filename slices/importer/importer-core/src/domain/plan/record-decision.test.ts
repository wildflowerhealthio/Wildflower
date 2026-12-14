import { HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  drBrown,
  entryOf,
  prescription,
  samplePlan,
  storedBrown,
  storedTyra,
} from '../../testing/import-plan.test-helpers.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'
import * as ImportPlan from './import-plan.ts'
import * as PlanEntry from './plan-entry.ts'
import * as RecordChoice from './record-choice.ts'
import * as RecordDecision from './record-decision.ts'
import * as Suggestion from './suggestion.ts'

/**
 * Covers what can be asked of a record's decision through a value that
 * holds it: what was suggested, the effective choice, whether the
 * reviewer changed it, and whether the reviewer is asked about it.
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

describe('RecordDecision.suggestedChoiceOf', () => {
  it('should give what each record was suggested, whatever the reviewer chose', () => {
    // Arrange
    const plan = ImportPlan.choose(samplePlan(), [prescriptionKey], RecordChoice.DontAdd())

    // Act
    const suggested = plan.entries.map(RecordDecision.suggestedChoiceOf)

    // Assert
    expect(suggested).toEqual([
      Option.some(tyraMerge),
      Option.some(RecordChoice.SaveAsNewRecord()),
      Option.some(RecordChoice.mergeTakingNoField(storedBrown)),
    ])
  })
})

describe('RecordDecision.effectiveChoiceOf, effectiveChoiceIfMerge and isUndecided', () => {
  it('should take the reviewer’s choice over the suggestion’s, and leave a record neither chose for undecided', () => {
    // Arrange — suggested a merge, the same then chosen not to add, and a record left undecided
    const [suggestedMerge] = samplePlan().entries
    if (suggestedMerge === undefined) throw new Error('The sample plan has three records')
    const entries = [
      suggestedMerge,
      PlanEntry.withChoice(suggestedMerge, RecordChoice.DontAdd()),
      entryOf([drBrown], Suggestion.make(Option.none(), Suggestion.NameMatchReferenced())),
    ]

    // Act
    const decided = entries.map((entry) => ({
      effectiveChoice: RecordDecision.effectiveChoiceOf(entry),
      effectiveChoiceIfMerge: RecordDecision.effectiveChoiceIfMerge(entry),
      isUndecided: RecordDecision.isUndecided(entry),
    }))

    // Assert
    expect(decided).toEqual([
      {
        effectiveChoice: Option.some(tyraMerge),
        effectiveChoiceIfMerge: Option.some(tyraMerge),
        isUndecided: false,
      },
      {
        effectiveChoice: Option.some(RecordChoice.DontAdd()),
        effectiveChoiceIfMerge: Option.none(),
        isUndecided: false,
      },
      {
        effectiveChoice: Option.none(),
        effectiveChoiceIfMerge: Option.none(),
        isUndecided: true,
      },
    ])
  })
})

describe('RecordDecision.isAskedOfReviewer', () => {
  it('should list a record under Needs a decision by its suggestion’s reason alone, chosen for or not', () => {
    // Arrange
    const plan = samplePlan()
    const chosen = ImportPlan.choose(plan, [drBrownKey], RecordChoice.SaveAsNewRecord())

    // Act
    const isAskedOfReviewer = [plan, chosen].map(({ entries }) =>
      entries.map(RecordDecision.isAskedOfReviewer)
    )

    // Assert
    expect(isAskedOfReviewer).toEqual([
      [false, false, true],
      [false, false, true],
    ])
  })
})

describe('RecordDecision.isChanged', () => {
  it('should mark a record changed when the reviewer chooses other than the suggestion', () => {
    // Arrange / Act
    const chosen = ImportPlan.choose(samplePlan(), [prescriptionKey], RecordChoice.DontAdd())

    // Assert
    expect(RecordDecision.isChanged(entryUnder(chosen, prescriptionKey))).toBe(true)
  })

  it('should not mark a record changed when the reviewer chooses what was suggested', () => {
    // Arrange / Act
    const chosen = ImportPlan.choose(
      samplePlan(),
      [drBrownKey],
      RecordChoice.MergeIntoExistingRecord({ existing: storedBrown, fieldsTaken: HashSet.empty() })
    )

    // Assert
    expect(RecordDecision.isChanged(entryUnder(chosen, drBrownKey))).toBe(false)
  })
})
