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
import type * as PlannedRecord from '../plan/planned-record.ts'
import * as RecordChoice from '../plan/record-choice.ts'
import * as Contributions from './contributions.ts'
import { foldInMergeOrder } from './fold-in-merge-order.ts'

/**
 * Covers the fold over a plan in merge order: each record's step is handed
 * the contributions ahead of it in merge order, and the results come back
 * in plan order.
 */

/** A record of Tyra keyed by `value`, stating `gender`, suggested to merge into her server record taking it. */
const tyraTakingGender = (
  value: string,
  gender: string,
  overrides: Partial<PlacedResource.Type> = {}
): PlannedRecord.Type =>
  plannedOf(
    [copyOf(detached(tyraWire(value, { gender })), value, 'a.har', overrides)],
    Suggestion.make(
      Option.some(
        RecordChoice.MergeIntoExistingRecord({
          existing: storedTyra,
          fieldsTaken: HashSet.make('gender'),
        })
      ),
      Suggestion.OneIdentifierMatch()
    )
  )

/** The gender each record sees her server record at, beside it merging by its suggestion. */
const genderSeen = (
  contributionsAhead: Contributions.Type,
  planned: PlannedRecord.Type
): readonly [unknown, PlannedRecord.Type] => {
  const applied = Contributions.withContributionsApplied(contributionsAhead, storedTyra)
  return [applied.resourceType === 'Patient' ? (applied.gender ?? null) : null, planned]
}

describe('foldInMergeOrder', () => {
  it('should hand each record the contributions ahead of it in merge order, the results in plan order', () => {
    // Arrange
    const records = [
      tyraTakingGender('tyra-placeholder', 'other', { isPlaceholder: true }),
      tyraTakingGender('tyra', 'male'),
      tyraTakingGender('tyra-again', 'female'),
    ]

    // Act
    const seen = foldInMergeOrder(records, genderSeen)

    // Assert
    expect(seen).toEqual(['female', null, 'male'])
  })
})
