import { type RecordReview, recordReviewFromParts } from '../review/record-review.ts'

/**
 * Builders for the tests of what a review says of one record: a record
 * review no review gives.
 */

/**
 * `recordReview` counted as referenced by `referrers` records, its other
 * parts as they are, so a record alone in its plan can be read as a
 * referenced one.
 */
const recordReviewWithReferrers = (
  { entry, label, possibleMerges, suggestedDifferences }: RecordReview,
  referrers: number
): RecordReview =>
  recordReviewFromParts({ entry, label, referrers, possibleMerges, suggestedDifferences })

export { recordReviewWithReferrers }
