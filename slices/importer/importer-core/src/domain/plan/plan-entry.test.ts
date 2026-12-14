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
  storedTyra,
} from '../../testing/import-plan.test-helpers.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import * as PlacedResource from '../records/placed-resource.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as ImportPlan from './import-plan.ts'
import * as PlanEntry from './plan-entry.ts'
import * as RecordChoice from './record-choice.ts'
import * as Suggestion from './suggestion.ts'

/**
 * Covers what a plan entry says of itself: its effective choice, whether
 * it needs a decision, whether the reviewer changed it, and whether an
 * edit stands under another choice.
 */

const prescriptionKey = PlacedResource.recordKeyOf(prescription)
const drBrownKey = PlacedResource.recordKeyOf(drBrown)

/** The entry of the record under `key` in `plan`. */
const entryUnder = (plan: ImportPlan.Type, key: RecordKey.Type): PlanEntry.Type =>
  Option.getOrThrow(ImportPlan.get(plan, key))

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

describe('PlanEntry.idIfAdded', () => {
  it('should give the existing record’s id for a merge, the id if saved as new for a record saved as new, and none for one not added', () => {
    // Arrange — Tyra merges, the prescription is saved as new, Dr. Brown merges, and Tyra again, not added
    const { entries } = samplePlan()
    const [tyra, prescriptionEntry] = entries
    if (tyra === undefined || prescriptionEntry === undefined)
      throw new Error('The sample plan has three records')
    const notAdded = PlanEntry.withChoice(tyra, RecordChoice.DontAdd())

    // Act
    const ids = [...entries, notAdded].map(PlanEntry.idIfAdded)

    // Assert
    expect(ids).toEqual([
      Option.some('p-1'),
      Option.some(prescriptionEntry.idIfSavedAsNew),
      Option.some('pr-1'),
      Option.none(),
    ])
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

describe('PlanEntry.keepsEdit', () => {
  it('should keep an edit between two choices when neither merges, or both merge into one existing record whatever fields each takes', () => {
    // Arrange — Dr. Brown with no suggestion, under each choice beside where its edit stands
    const undecided = entryOf(
      [drBrown],
      Suggestion.make(Option.none(), Suggestion.NameMatchReferenced())
    )
    const choices: readonly (readonly [Option.Option<RecordChoice.Type>, string])[] = [
      [Option.none(), 'no merge'],
      [Option.some(RecordChoice.SaveAsNewRecord()), 'no merge'],
      [Option.some(RecordChoice.DontAdd()), 'no merge'],
      [Option.some(RecordChoice.mergeTakingNoField(storedBrown)), 'Dr. Brown merged'],
      [
        Option.some(
          RecordChoice.MergeIntoExistingRecord({
            existing: storedBrown,
            fieldsTaken: HashSet.make('gender'),
          })
        ),
        'Dr. Brown merged',
      ],
      [Option.some(RecordChoice.mergeTakingNoField(storedTyra)), 'Tyra merged'],
    ]
    const entries = choices.map(([chosen]) =>
      Option.match(chosen, {
        onNone: () => undecided,
        onSome: (choice) => PlanEntry.withChoice(undecided, choice),
      })
    )

    // Act
    const keepsEdit = entries.map((before) =>
      entries.map((after) => PlanEntry.keepsEdit(before, after))
    )

    // Assert
    expect(keepsEdit).toEqual(
      choices.map(([, beforePlace]) => choices.map(([, afterPlace]) => beforePlace === afterPlace))
    )
  })
})

describe('PlanEntry, an edit when the choice changes', () => {
  /** The entry of the record under `key` as suggested, edited to its own resource. */
  const editedUnder = (key: RecordKey.Type): PlanEntry.Type => {
    const suggested = entryUnder(samplePlan(), key)
    return PlanEntry.withEdit(suggested, Option.some(IncomingRecord.resourceOf(suggested.record)))
  }

  it('should keep the edit when the choice moves among no choice, Save as new and Don’t add, each of which starts it from the record’s own resource', () => {
    // Arrange — the prescription, suggested Save as new, edited; and edited with no choice
    const edited = editedUnder(prescriptionKey)
    const unchosen = PlanEntry.withEdit(
      PlanEntry.make(edited, Suggestion.make(Option.none(), edited.suggestion.reason)),
      edited.edit
    )

    // Act
    const notAdded = PlanEntry.withChoice(edited, RecordChoice.DontAdd())
    const changes = [
      notAdded,
      PlanEntry.withChoiceCleared(notAdded),
      PlanEntry.withChoice(unchosen, RecordChoice.SaveAsNewRecord()),
      PlanEntry.withChoice(unchosen, RecordChoice.DontAdd()),
    ]

    // Assert
    expect(changes.map(({ edit }) => edit)).toEqual(changes.map(() => edited.edit))
  })

  it('should remove the edit when the choice moves into, out of, or between merges', () => {
    // Arrange — the prescription, suggested Save as new, and Dr. Brown, suggested a merge into his stored record, each edited
    const editedPrescription = editedUnder(prescriptionKey)
    const editedBrown = editedUnder(drBrownKey)

    // Act
    const changes = [
      PlanEntry.withChoice(editedPrescription, RecordChoice.mergeTakingNoField(storedBrown)),
      PlanEntry.withChoice(editedBrown, RecordChoice.DontAdd()),
      PlanEntry.withChoice(editedBrown, RecordChoice.mergeTakingNoField(storedTyra)),
    ]

    // Assert
    expect(changes.map(({ edit }) => edit)).toEqual(changes.map(() => Option.none()))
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

  it('should remove the edit when a reset moves where it starts, and keep it when it does not', () => {
    // Arrange — Dr. Brown, suggested a merge, and the prescription, suggested Save as new, each not added, then edited
    const notAddedThenEdited = (key: RecordKey.Type): PlanEntry.Type => {
      const notAdded = PlanEntry.withChoice(entryUnder(samplePlan(), key), RecordChoice.DontAdd())
      return PlanEntry.withEdit(notAdded, Option.some(IncomingRecord.resourceOf(notAdded.record)))
    }
    const brown = notAddedThenEdited(drBrownKey)
    const prescriptionEntry = notAddedThenEdited(prescriptionKey)

    // Act
    const resets = [brown, prescriptionEntry].map(PlanEntry.withChoiceCleared)

    // Assert
    expect(resets.map(({ edit }) => edit)).toEqual([Option.none(), prescriptionEntry.edit])
  })
})

describe('PlanEntry.reviewedResourceIfChosen', () => {
  it('should give the edit for a choice that keeps it, and the record’s own resource for one that removes it', () => {
    // Arrange — Dr. Brown, suggested a merge into his stored record, edited
    const suggested = entryUnder(samplePlan(), drBrownKey)
    const edit = { ...drBrown.resource, gender: 'other' } as const
    const edited = PlanEntry.withEdit(suggested, Option.some(edit))

    // Act
    const brought = [
      PlanEntry.reviewedResourceIfChosen(edited, RecordChoice.mergeTakingNoField(storedBrown)),
      PlanEntry.reviewedResourceIfChosen(edited, RecordChoice.mergeTakingNoField(storedTyra)),
      PlanEntry.reviewedResourceIfChosen(edited, RecordChoice.SaveAsNewRecord()),
    ]

    // Assert
    const own = IncomingRecord.resourceOf(suggested.record)
    expect(brought).toEqual([edit, own, own])
  })
})
