/**
 * Record review: what a review says of one of its records, read off the
 * review and the record as it resolves.
 *
 * @packageDocumentation
 */
import { Data } from 'effect'

import { type Difference, type PlanEntry, RecordKeyed, RecordReferences } from '../domain/index.ts'
import {
  type PossibleMerge,
  possibleMergesOfRecord,
  suggestedDifferencesOf,
} from './possible-merges.ts'
import type * as PlanResolution from './resolve/plan-resolution.ts'
import type { Review } from './review.ts'

/**
 * What a review says of one of its records: its entry, how the plan counts
 * it, how many records of the import reference it, the existing records it
 * could merge into, and what the merge its suggestion makes would change.
 *
 * @remarks
 * A `Data` value: equal to another when its entry and its suggested
 * differences are the same objects, its label and count the same, and its
 * possible merges equal. So after a choice, the record review of a record
 * the choice changes nothing for is equal to the one before
 * (`reviewWithPlan`, `possibleMergesOfRecord`, `suggestedDifferencesOf`).
 */
interface RecordReview {
  readonly entry: PlanEntry.Type
  /** How the plan counts it now (its resolved record's `label`). */
  readonly label: PlanResolution.Label
  /** How many records of the import reference it (`RecordReferences.referrersOf`). */
  readonly referrers: number
  /** The existing records it could merge into (`possibleMergesOfRecord`). */
  readonly possibleMerges: readonly PossibleMerge[]
  /** What merging into the existing record its suggestion merges into would change (`suggestedDifferencesOf`); none when it suggests no merge. */
  readonly suggestedDifferences: readonly Difference.Type[]
}

/** What `review` says of `resolved`, one of its resolved records. */
const recordReviewOf = (
  review: Pick<Review, 'plan' | 'possibleMerges'>,
  resolved: PlanResolution.ResolvedRecord
): RecordReview => {
  const { entry, label } = resolved
  const key = RecordKeyed.keyOf(entry)
  return Data.struct({
    entry,
    label,
    referrers: RecordReferences.referrersOf(review.plan.recordReferences, key).length,
    possibleMerges: possibleMergesOfRecord(review.possibleMerges, key),
    suggestedDifferences: suggestedDifferencesOf(review.possibleMerges, entry),
  })
}

export { recordReviewOf }
export type { RecordReview }
