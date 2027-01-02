import { HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  entryIn,
  fromLab,
  fromPharmacy,
  storedTyra as storedLabTyra,
} from '../../testing/combined-records.test-helpers.ts'
import {
  drBrown,
  entryOf,
  exactMatches,
  fuzzyMatches,
  keyByBatchScopedKey,
  reasonHoldingMatchesOf,
  serverHolding,
  stored,
  tyraWire,
  OTHER_SOURCE,
  prescription,
  samplePlan,
  storedBrown,
  storedTyra,
  tyraA,
} from '../../testing/import-plan.test-helpers.ts'
import { planOf } from '../../testing/resolve-plan.test-helpers.ts'
import * as IncomingResource from '../records/incoming-resource.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'
import * as ImportPlan from './import-plan.ts'
import * as PlanEntry from './plan-entry.ts'
import * as RecordChoice from './record-choice.ts'
import * as RecordReviewed from './record-reviewed.ts'
import * as Suggestion from './suggestion.ts'

/**
 * Covers what a plan entry says of itself: what the reviewer's choice and
 * edit make of it, the id it is written under, and whether an edit stands
 * under another choice.
 */

const prescriptionKey = RecordKeyed.keyOf(prescription)
const drBrownKey = RecordKeyed.keyOf(drBrown)

/** A combination into the incoming record under the key given `batchScopedKey`. */
const combineIntoIncoming = (batchScopedKey: string): RecordChoice.Type =>
  RecordChoice.CombineIntoIncomingRecord({ nextConstituent: keyByBatchScopedKey(batchScopedKey) })

/** The entry of the record under `key` in `plan`. */
const entryUnder = (plan: ImportPlan.Type, key: RecordKey.Type): PlanEntry.Type =>
  Option.getOrThrow(ImportPlan.get(plan, key))

describe('PlanEntry.withChoice, withChoiceCleared and withEdit', () => {
  it('should set the reviewer’s choice over the suggestion, and clear it back to the suggestion', () => {
    // Arrange
    const suggested = entryUnder(samplePlan(), prescriptionKey)

    // Act
    const chosen = PlanEntry.withChoice(suggested, RecordChoice.DontAdd())
    const cleared = PlanEntry.withChoiceCleared(chosen)

    // Assert
    expect([
      RecordReviewed.effectiveChoiceOf(chosen),
      RecordReviewed.effectiveChoiceOf(cleared),
    ]).toEqual([Option.some(RecordChoice.DontAdd()), suggested.suggestion.choice])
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

  it('should give back the entry itself for a choice equal to the one it holds, and a new entry for a merge into another object of the same server record', () => {
    // Arrange
    const chosen = PlanEntry.withChoice(
      entryUnder(samplePlan(), RecordKeyed.keyOf(tyraA)),
      RecordChoice.mergeTakingNoField(storedTyra)
    )

    // Act
    const chosenAgain = [
      PlanEntry.withChoice(chosen, RecordChoice.mergeTakingNoField(storedTyra)),
      PlanEntry.withChoice(chosen, RecordChoice.mergeTakingNoField({ ...storedTyra })),
      PlanEntry.withChoice(chosen, RecordChoice.DontAdd()),
    ]

    // Assert
    expect(chosenAgain.map((entry) => entry === chosen)).toEqual([true, false, false])
  })
})

describe('PlanEntry.idIfAdded', () => {
  it('should give the existing record’s id for a merge, the id if saved as new for a record saved as new, and none for one not added or combined into an incoming record', () => {
    // Arrange — Tyra merges, the prescription is saved as new, Dr. Brown merges, and Tyra again, not added, then combined into the prescription's record
    const { entries } = samplePlan()
    const [tyra, prescriptionEntry] = entries
    if (tyra === undefined || prescriptionEntry === undefined)
      throw new Error('The sample plan has three records')
    const notAdded = PlanEntry.withChoice(tyra, RecordChoice.DontAdd())
    const combinedIntoIncoming = PlanEntry.withChoice(tyra, combineIntoIncoming('rx-2'))

    // Act
    const ids = [...entries, notAdded, combinedIntoIncoming].map(PlanEntry.idIfAdded)

    // Assert
    expect(ids).toEqual([
      Option.some('p-1'),
      Option.some(PlanEntry.idIfSavedAsNew(prescriptionEntry)),
      Option.some('pr-1'),
      Option.none(),
      Option.none(),
    ])
  })
})

describe('PlanEntry.keepsEdit', () => {
  it('should keep an edit between two choices when neither goes into another record, or both merge into one existing record whatever fields each takes, or combine into one incoming record', () => {
    // Arrange — Dr. Brown with no suggestion, under each choice beside where its edit stands
    const undecided = entryOf([drBrown], (found) =>
      Suggestion.make(Option.none(), reasonHoldingMatchesOf(found))
    )
    const choices: readonly (readonly [Option.Option<RecordChoice.Type>, string])[] = [
      [Option.none(), 'into no other record'],
      [Option.some(RecordChoice.SaveAsNewRecord()), 'into no other record'],
      [Option.some(RecordChoice.DontAdd()), 'into no other record'],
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
      [Option.some(combineIntoIncoming('lab-brown')), 'combined into the lab’s Dr. Brown'],
      [Option.some(combineIntoIncoming('lab-brown')), 'combined into the lab’s Dr. Brown'],
      [Option.some(combineIntoIncoming('rx-brown')), 'combined into the pharmacy’s Dr. Brown'],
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

describe('PlanEntry.hasIdentityMatchThatMayBeItsOwn', () => {
  it.each([
    { found: 'nothing', searchResult: Option.none(), mayBeItsOwn: false },
    {
      found: 'a record carrying its identifier',
      searchResult: Option.some(exactMatches(storedLabTyra)),
      mayBeItsOwn: true,
    },
    {
      found: 'a record carrying its identifier that is evidently a stranger, born another day',
      searchResult: Option.some(
        exactMatches(
          stored({
            ...tyraWire('rx-tyra', { birthDate: '1950-01-01' }, OTHER_SOURCE),
            id: 'stranger',
          })
        )
      ),
      mayBeItsOwn: false,
    },
    {
      found: 'a record by name alone',
      searchResult: Option.some(fuzzyMatches([storedLabTyra, 'probable'])),
      mayBeItsOwn: false,
    },
  ])(
    'should say whether a match on the server may be the record’s own when it found $found',
    ({ searchResult, mayBeItsOwn }) => {
      // Arrange
      const plan = planOf(
        [fromLab, fromPharmacy],
        serverHolding(
          Option.match(searchResult, {
            onNone: () => [],
            onSome: (found) => [[RecordKeyed.keyOf(fromPharmacy), found] as const],
          })
        )
      )

      // Act
      const hasIt = PlanEntry.hasIdentityMatchThatMayBeItsOwn(entryIn(plan, fromPharmacy))

      // Assert
      expect(hasIt).toBe(mayBeItsOwn)
    }
  )
})

describe('PlanEntry, an edit when the choice changes', () => {
  /** The entry of the record under `key` as suggested, edited to its own resource. */
  const editedUnder = (key: RecordKey.Type): PlanEntry.Type => {
    const suggested = entryUnder(samplePlan(), key)
    return PlanEntry.withEdit(suggested, Option.some(IncomingResource.resourceOf(suggested)))
  }

  it('should keep the edit when the choice moves among no choice, Save as new and Don’t add, each of which starts it from the record’s own resource', () => {
    // Arrange — the prescription, suggested Save as new, edited; and edited with no choice
    const edited = editedUnder(prescriptionKey)
    const unchosen = PlanEntry.withEdit(
      PlanEntry.make(edited.record, Suggestion.make(Option.none(), edited.suggestion.reason)),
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

  it('should remove the edit when the choice moves into, out of, or between merges into existing records and combinations into incoming ones', () => {
    // Arrange — the prescription, suggested Save as new, and Dr. Brown, suggested a merge into his stored record, each edited
    const editedPrescription = editedUnder(prescriptionKey)
    const editedBrown = editedUnder(drBrownKey)

    // Act
    const changes = [
      PlanEntry.withChoice(editedPrescription, RecordChoice.mergeTakingNoField(storedBrown)),
      PlanEntry.withChoice(editedBrown, RecordChoice.DontAdd()),
      PlanEntry.withChoice(editedBrown, RecordChoice.mergeTakingNoField(storedTyra)),
      PlanEntry.withChoice(editedPrescription, combineIntoIncoming('rx-2')),
      PlanEntry.withChoice(editedBrown, combineIntoIncoming('lab-brown')),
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
      return PlanEntry.withEdit(notAdded, Option.some(IncomingResource.resourceOf(notAdded.record)))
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
    const own = IncomingResource.resourceOf(suggested)
    expect(brought).toEqual([edit, own, own])
  })
})
