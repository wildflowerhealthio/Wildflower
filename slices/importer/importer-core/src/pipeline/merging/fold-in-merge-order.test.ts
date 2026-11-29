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
import { foldInMergeOrder } from './fold-in-merge-order.ts'
import * as KeptRecords from './kept-records.ts'

/**
 * Covers the fold over a plan in merge order: each record's step sees the
 * merges of the records ahead of it in merge order, and the results come
 * back in plan order.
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
  keptRecords: KeptRecords.Type,
  planned: PlannedRecord.Type
): readonly [unknown, KeptRecords.MergingRecord] => {
  const kept = KeptRecords.asMergedIn(keptRecords, storedTyra)
  return [
    kept.resourceType === 'Patient' ? (kept.gender ?? null) : null,
    KeptRecords.asReviewed(planned),
  ]
}

describe('foldInMergeOrder', () => {
  it('should hand each record the merges of the records ahead of it in merge order, the results in plan order', () => {
    // Arrange
    const records = [
      tyraTakingGender('tyra-placeholder', 'other', { isPlaceholder: true }),
      tyraTakingGender('tyra', 'male'),
      tyraTakingGender('tyra-again', 'female'),
    ]

    // Act
    const seen = foldInMergeOrder(records, ({ record }) => record, genderSeen)

    // Assert
    expect(seen).toEqual(['female', null, 'male'])
  })
})
