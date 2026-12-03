import { HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as PlanEntry from '../domain/plan/plan-entry.ts'
import * as RecordChoice from '../domain/plan/record-choice.ts'
import * as Suggestion from '../domain/plan/suggestion.ts'
import type * as PlacedResource from '../domain/records/placed-resource.ts'
import {
  copyOf,
  detached,
  entryOf,
  storedTyra,
  tyraWire,
} from '../testing/import-plan.test-helpers.ts'
import * as Contributions from './contributions.ts'
import { contributionsAheadOfEach, decideInMergeOrder } from './walk-in-merge-order.ts'

/**
 * Covers the walk of a plan in merge order: each entry is handed the
 * contributions ahead of its record in merge order, whether its choice is
 * decided during the walk or already, and the entries come back in plan
 * order.
 */

/** The entry of a Tyra keyed by `value`, stating `gender`, with `choice` suggested for it. */
const tyraWith = (
  value: string,
  gender: string,
  choice: Option.Option<RecordChoice.Type>,
  overrides: Partial<PlacedResource.Type> = {}
): PlanEntry.Type =>
  entryOf(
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

/** The gender `entry`'s resource states, `null` when none. */
const statedGenderOf = (entry: PlanEntry.Type): unknown => {
  const resource = PlanEntry.reviewedResourceOf(entry)
  return resource.resourceType === 'Patient' ? (resource.gender ?? null) : null
}

/** A placeholder Tyra ahead of two decoded Tyras in plan order, each stating another gender. */
const threeTyras = (choice: Option.Option<RecordChoice.Type>): readonly PlanEntry.Type[] => [
  tyraWith('tyra-placeholder', 'other', choice, { isPlaceholder: true }),
  tyraWith('tyra', 'male', choice),
  tyraWith('tyra-again', 'female', choice),
]

describe('decideInMergeOrder', () => {
  it('should hand each decision the contributions the decisions ahead of it in merge order make, the entries in plan order', () => {
    // Arrange — each entry takes Tyra's gender only while no record ahead has given her one
    const takingGenderWhileUnset = (
      contributionsAhead: Contributions.Type,
      entry: PlanEntry.Type
    ): PlanEntry.Type =>
      PlanEntry.withChoice(
        entry,
        genderWith(contributionsAhead) === null ? intoTyraTaking('gender') : intoTyraTaking()
      )

    // Act
    const decided = decideInMergeOrder(threeTyras(Option.none()), takingGenderWhileUnset)

    // Assert — the decoded Tyra first in merge order takes it, the placeholder last
    expect(
      decided.map((entry) => ({
        states: statedGenderOf(entry),
        fieldsTaken: Option.map(PlanEntry.effectiveChoice(entry), (choice) =>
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
  it('should give each entry the contributions ahead of its record in merge order, the entries in plan order', () => {
    // Arrange
    const entries = threeTyras(Option.some(intoTyraTaking('gender')))

    // Act
    const ahead = contributionsAheadOfEach(entries)

    // Assert
    expect(
      ahead.map(({ entry, contributionsAhead }) => ({
        isSameEntry: entries.includes(entry),
        gender: genderWith(contributionsAhead),
      }))
    ).toEqual([
      { isSameEntry: true, gender: 'female' },
      { isSameEntry: true, gender: null },
      { isSameEntry: true, gender: 'male' },
    ])
  })
})
