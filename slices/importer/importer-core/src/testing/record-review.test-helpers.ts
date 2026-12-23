import { type RecordReview, recordReviewFromParts } from '../review/record-review.ts'

/**
 * Builders for the tests of what a review says of one record: a record
 * review counted as referenced by a given number of records, which no
 * review of a plan holding that record alone gives.
 */

/**
 * `recordReview` counted as referenced by `referrers` records, its other
 * parts as they are, so a record alone in its plan can be read as a
 * referenced one.
 */
const recordReviewWithReferrers = (
  { entry, label, possibleMerges, entriesMergingIntoIt, mergedIntoIfNotSavedAsNew }: RecordReview,
  referrers: number
): RecordReview =>
  recordReviewFromParts({
    entry,
    label,
    referrers,
    possibleMerges,
    entriesMergingIntoIt,
    mergedIntoIfNotSavedAsNew,
  })

export { recordReviewWithReferrers }
