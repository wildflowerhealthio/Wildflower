import { MatchBasis, type ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  ImportPlan,
  ContributionsMemo,
  PlanEntry,
  RecordChoice,
  RecordReviewed,
  Suggestion,
  type FileSetRecord,
} from '../domain/index.ts'
import {
  samplePlan,
  fileSetRecordOf,
  detached,
  entryOf,
  reasonHoldingMatchesOf,
  storedTyra,
  tyraWire,
} from '../testing/import-plan.test-helpers.ts'
import * as MergeSequencesByRecordMergedInto from './merge-sequences-by-record-merged-into.ts'
import { accumulatedIntoRecordsOfEach, decideEntriesInMergeOrder } from './walk-in-merge-order.ts'

/**
 * Covers the walk of a plan in merge order: each entry is handed what has
 * accumulated into records when its record's turn comes, whether its
 * choice is decided during the walk or already, and the entries come back
 * in plan order.
 */

/** Tyra's server record, matched certain by its one identifier. */
const certainlyTyra: ResourceMatch.Type = {
  resource: storedTyra,
  basis: MatchBasis.ByIdentifier({
    recordsWithIdentifier: 1,
    nameAgreement: Option.none(),
    evidenceOfDifferentEntities: Option.none(),
    gradeOfPatientMatch: Option.none(),
  }),
}

/** The entry of a Tyra keyed by `value`, stating `gender`, matched certain to Tyra's server record, with `choice` suggested for it. */
const tyraWith = (
  value: string,
  gender: string,
  choice: Option.Option<RecordChoice.Type>,
  overrides: Partial<FileSetRecord.Type> = {}
): PlanEntry.Type =>
  entryOf([fileSetRecordOf(detached(tyraWire(value, { gender })), value, 'a.har', overrides)], () =>
    Suggestion.make(choice, reasonHoldingMatchesOf({ matches: [certainlyTyra] }))
  )

/** Merge into Tyra's server record, taking `fieldsTaken`. */
const intoTyraTaking = (...fieldsTaken: readonly string[]): RecordChoice.Type =>
  RecordChoice.MergeIntoExistingRecord({
    existing: storedTyra,
    fieldsTaken: HashSet.make(...fieldsTaken),
  })

/** The gender Tyra's server record has with `accumulatedIntoRecords` applied, `null` when none. */
const genderWith = (accumulatedIntoRecords: MergeSequencesByRecordMergedInto.Type): unknown => {
  const applied = MergeSequencesByRecordMergedInto.applyTo(
    ContributionsMemo.make(),
    accumulatedIntoRecords,
    storedTyra
  )
  return applied.resourceType === 'Patient' ? (applied.gender ?? null) : null
}

/** The gender `entry`'s resource states, `null` when none. */
const statedGenderOf = (entry: PlanEntry.Type): unknown => {
  const resource = RecordReviewed.reviewedResourceOf(entry)
  return resource.resourceType === 'Patient' ? (resource.gender ?? null) : null
}

/** An implied Tyra ahead of two decoded Tyras in plan order, each stating another gender. */
const threeTyras = (choice: Option.Option<RecordChoice.Type>): readonly PlanEntry.Type[] => [
  tyraWith('tyra-implied', 'other', choice, { isImplied: true }),
  tyraWith('tyra', 'male', choice),
  tyraWith('tyra-again', 'female', choice),
]

describe('decideEntriesInMergeOrder', () => {
  it('should hand each decision what the decisions before it in merge order have accumulated into records, the entries in plan order', () => {
    // Arrange — each entry takes Tyra's gender only while no record before it in merge order has given her one
    const takingGenderWhileUnset = (
      accumulatedIntoRecords: MergeSequencesByRecordMergedInto.Type,
      entry: PlanEntry.Type
    ): PlanEntry.Type =>
      PlanEntry.withChoice(
        entry,
        genderWith(accumulatedIntoRecords) === null ? intoTyraTaking('gender') : intoTyraTaking()
      )

    // Act
    const decided = decideEntriesInMergeOrder(
      ContributionsMemo.make(),
      threeTyras(Option.none()),
      takingGenderWhileUnset
    )

    // Assert — the decoded Tyra first in merge order takes it, the implied one last
    expect(
      decided.map((entry) => ({
        states: statedGenderOf(entry),
        fieldsTaken: Option.map(RecordReviewed.effectiveChoiceOf(entry), (choice) =>
          choice._tag === 'MergeIntoExistingRecord' ? [...HashSet.values(choice.fieldsTaken)] : []
        ),
      }))
    ).toEqual([
      { states: 'other', fieldsTaken: Option.some([]) },
      { states: 'male', fieldsTaken: Option.some(['gender']) },
      { states: 'female', fieldsTaken: Option.some([]) },
    ])
  })
})

describe('accumulatedIntoRecordsOfEach', () => {
  it('should give each entry what has accumulated into records when its record’s turn comes, the entries in plan order', () => {
    // Arrange
    const entries = threeTyras(Option.some(intoTyraTaking('gender')))
    const plan = ImportPlan.withEntries(samplePlan(), entries)

    // Act
    const withAccumulated = accumulatedIntoRecordsOfEach(plan)

    // Assert
    expect(
      withAccumulated.map(({ entry, accumulatedIntoRecords }) => ({
        isSameEntry: entries.includes(entry),
        gender: genderWith(accumulatedIntoRecords),
      }))
    ).toEqual([
      { isSameEntry: true, gender: 'female' },
      { isSameEntry: true, gender: null },
      { isSameEntry: true, gender: 'male' },
    ])
  })
})
