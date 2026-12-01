import { HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type * as PlacedResource from '../3-place/placed-resource.ts'
import * as Suggestion from '../6-suggest/suggestion.ts'
import {
  copyOf,
  detached,
  plannedOf,
  storedTyra,
  tyraWire,
} from '../plan/import-plan.test-helpers.ts'
import * as PlannedRecord from '../plan/planned-record.ts'
import * as RecordChoice from '../plan/record-choice.ts'
import * as Contributions from './contributions.ts'
import { contributionsAheadOfEach, decideInMergeOrder } from './walk-in-merge-order.ts'

/**
 * Covers the walk of a plan in merge order: each record is handed the
 * contributions ahead of it in merge order, whether its choice is decided
 * during the walk or already, and the records come back in plan order.
 */

/** A record of Tyra keyed by `value`, stating `gender`, with `choice` suggested for it. */
const tyraWith = (
  value: string,
  gender: string,
  choice: Option.Option<RecordChoice.Type>,
  overrides: Partial<PlacedResource.Type> = {}
): PlannedRecord.Type =>
  plannedOf(
    [copyOf(detached(tyraWire(value, { gender })), value, 'a.har', overrides)],
    Suggestion.make(choice, Suggestion.OneIdentifierMatch())
  )

/** Merge into Tyra's server record, taking `fieldsTaken`. */
const intoTyraTaking = (...fieldsTaken: readonly string[]): RecordChoice.Type =>
  RecordChoice.MergeIntoExistingRecord({
    existing: storedTyra,
    fieldsTaken: HashSet.make(...fieldsTaken),
  })

/** The gender Tyra's server record has with `contributionsAhead` applied, `null` when none. */
const genderWith = (contributionsAhead: Contributions.Type): unknown => {
  const applied = Contributions.withContributionsApplied(contributionsAhead, storedTyra)
  return applied.resourceType === 'Patient' ? (applied.gender ?? null) : null
}

/** The gender `planned`'s resource states, `null` when none. */
const statedGenderOf = (planned: PlannedRecord.Type): unknown => {
  const resource = PlannedRecord.reviewedResourceOf(planned)
  return resource.resourceType === 'Patient' ? (resource.gender ?? null) : null
}

/** A placeholder Tyra ahead of two decoded Tyras in plan order, each stating another gender. */
const threeTyras = (choice: Option.Option<RecordChoice.Type>): readonly PlannedRecord.Type[] => [
  tyraWith('tyra-placeholder', 'other', choice, { isPlaceholder: true }),
  tyraWith('tyra', 'male', choice),
  tyraWith('tyra-again', 'female', choice),
]

describe('decideInMergeOrder', () => {
  it('should hand each decision the contributions the decisions ahead of it in merge order make, the records in plan order', () => {
    // Arrange — each record takes Tyra's gender only while no record ahead has given her one
    const takingGenderWhileUnset = (
      contributionsAhead: Contributions.Type,
      planned: PlannedRecord.Type
    ): PlannedRecord.Type =>
      PlannedRecord.withChoice(
        planned,
        genderWith(contributionsAhead) === null ? intoTyraTaking('gender') : intoTyraTaking()
      )

    // Act
    const decided = decideInMergeOrder(threeTyras(Option.none()), takingGenderWhileUnset)

    // Assert — the decoded Tyra first in merge order takes it, the placeholder last
    expect(
      decided.map((planned) => ({
        states: statedGenderOf(planned),
        fieldsTaken: Option.map(PlannedRecord.effectiveChoice(planned), (choice) =>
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

describe('contributionsAheadOfEach', () => {
  it('should give each record the contributions ahead of it in merge order, the records in plan order', () => {
    // Arrange
    const records = threeTyras(Option.some(intoTyraTaking('gender')))

    // Act
    const ahead = contributionsAheadOfEach(records)

    // Assert
    expect(
      ahead.map(({ planned, contributionsAhead }) => ({
        isSameRecord: records.includes(planned),
        gender: genderWith(contributionsAhead),
      }))
    ).toEqual([
      { isSameRecord: true, gender: 'female' },
      { isSameRecord: true, gender: null },
      { isSameRecord: true, gender: 'male' },
    ])
  })
})
