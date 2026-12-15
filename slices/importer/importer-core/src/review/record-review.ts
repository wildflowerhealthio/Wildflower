/**
 * Record review: what a review says of one of its records, read off the
 * review and the record as it resolves.
 *
 * @packageDocumentation
 */
import type { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { Data } from 'effect'

import {
  type Difference,
  IncomingResource,
  type PlanEntry,
  RecordDesignation,
  FileSetMember,
  type RecordKey,
  RecordKeyed,
  RecordReferences,
  RecordReviewed,
} from '../domain/index.ts'
import {
  type PossibleMerge,
  possibleMergesOfRecord,
  suggestedDifferencesOf,
} from './possible-merges.ts'
import * as PlanResolution from './resolve/plan-resolution.ts'
import type { Review } from './review.ts'

/** What a record review is made of: every field of {@link RecordReview}. */
interface RecordReviewParts {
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

/**
 * What a review says of one of its records: its entry, how the plan counts
 * it, how many records of the import reference it, the existing records it
 * could merge into, and what the merge its suggestion makes would change.
 *
 * @remarks
 * A class, so that it is record keyed (`RecordKeyed.Type`), holds its
 * record's designation (`RecordDesignation.Type`) and file sets
 * (`FileSetMember.Type`), and holds its record as
 * reviewed (`RecordReviewed.Type`), which takes holding the record's
 * incoming resource (`IncomingResource.Type`): each by asking its entry.
 * Only {@link recordReviewOf} makes one.
 *
 * A `Data` value: equal to another when its entry and its suggested
 * differences are the same objects, its label and count the same, and its
 * possible merges equal. So after a choice, the record review of a record
 * the choice changes nothing for is equal to the one before
 * (`reviewWithPlan`, `possibleMergesOfRecord`, `suggestedDifferencesOf`).
 */
class RecordReview
  extends Data.Class<RecordReviewParts>
  implements
    RecordKeyed.Type,
    IncomingResource.Type,
    RecordDesignation.Type,
    FileSetMember.Type,
    RecordReviewed.Type
{
  /** The key of the record reviewed. */
  [RecordKeyed.symbol](): RecordKey.Type {
    return RecordKeyed.keyOf(this.entry)
  }

  /** The incoming resource of the record reviewed. */
  [IncomingResource.symbol](): DetachedResource.Type {
    return IncomingResource.resourceOf(this.entry)
  }

  /** The designation of the record reviewed. */
  [RecordDesignation.symbol](): string {
    return RecordDesignation.designationOf(this.entry)
  }

  /** The file sets the record reviewed is in. */
  [FileSetMember.symbol](): FileSetMember.Membership {
    return FileSetMember.membershipOf(this.entry)
  }

  /** What review made of the record: its entry's suggestion, choice and edit. */
  [RecordReviewed.symbol](): RecordReviewed.Review {
    return RecordReviewed.reviewOf(this.entry)
  }
}

/**
 * The record review with exactly these parts, taken as given: nothing here
 * checks that they are what a review says of `entry`'s record.
 * {@link recordReviewOf} decides them; a test that needs a record review no
 * review gives builds it here.
 */
const recordReviewFromParts = (parts: RecordReviewParts): RecordReview => new RecordReview(parts)

/** What `review` says of `resolved`, one of its resolved records. */
const recordReviewOf = (
  review: Pick<Review, 'plan' | 'possibleMerges'>,
  resolved: PlanResolution.ResolvedRecord
): RecordReview => {
  const key = RecordKeyed.keyOf(resolved)
  return recordReviewFromParts({
    entry: resolved.entry,
    label: PlanResolution.labelOf(resolved),
    referrers: RecordReferences.referrersOf(review.plan.recordReferences, key).length,
    possibleMerges: possibleMergesOfRecord(review.possibleMerges, key),
    suggestedDifferences: suggestedDifferencesOf(review.possibleMerges, resolved),
  })
}

export { recordReviewFromParts, recordReviewOf }
export type { RecordReview }
