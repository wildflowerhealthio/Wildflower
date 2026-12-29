/**
 * Record review: what a review says of one of its records, read off the
 * review and the record as it resolves.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithoutId } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, Option } from 'effect'

import {
  ImportPlan,
  IncomingResource,
  type PlanEntry,
  RecordDesignation,
  FileSetMember,
  type RecordKey,
  RecordKeyed,
  RecordReferences,
  RecordReviewed,
} from '../domain/index.ts'
import * as IncomingMerges from './incoming-merges.ts'
import { type PossibleMerge, possibleMergesOfRecord } from './possible-merges.ts'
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
  /** The entries of the incoming records merged into it (`IncomingMerges.entriesMergedInto`), which its card lists. */
  readonly entriesMergedIntoIt: readonly PlanEntry.Type[]
  /**
   * For a record merged into an incoming record, the entry that prevails
   * for it (`ImportPlan.prevailingEntryOf`), which says where it goes;
   * `None` for every other record, and when there is none.
   */
  readonly prevailingEntryIfMerged: Option.Option<PlanEntry.Type>
}

/**
 * What a review says of one of its records: its entry, how the plan counts
 * it, how many records of the import reference it, the existing records it
 * could merge into, the incoming records merged into it, and, when it is
 * merged into an incoming record, the one that prevails for it.
 *
 * @remarks
 * A class, so that it is record keyed (`RecordKeyed.Type`), holds its
 * record's designation (`RecordDesignation.Type`) and file sets
 * (`FileSetMember.Type`), and holds its record as
 * reviewed (`RecordReviewed.Type`), which takes holding the record's
 * incoming resource (`IncomingResource.Type`): each by asking its entry.
 * Only {@link recordReviewOf} makes one.
 *
 * A `Data` value: equal to another when its entry is the same object, its
 * label and count the same, its possible merges and the entries merged into
 * it equal, and the entry that prevails for it the same object. So after a
 * choice, the record review of a record the choice changes nothing for is
 * equal to the one before (`reviewWithPlan`, `possibleMergesOfRecord`).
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
  [IncomingResource.symbol](): FhirResourceWithoutId {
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
  review: Pick<Review, 'plan' | 'possibleMerges' | 'incomingMerges'>,
  resolved: PlanResolution.ResolvedRecord
): RecordReview => {
  const key = RecordKeyed.keyOf(resolved)
  return recordReviewFromParts({
    entry: resolved.entry,
    label: PlanResolution.labelOf(resolved),
    referrers: RecordReferences.referrersOf(review.plan.recordReferences, key).length,
    possibleMerges: possibleMergesOfRecord(review.possibleMerges, key),
    entriesMergedIntoIt: IncomingMerges.entriesMergedInto(review.incomingMerges, key),
    prevailingEntryIfMerged: RecordReviewed.isMergedIntoIncoming(resolved.entry)
      ? ImportPlan.prevailingEntryOf(review.plan, resolved.entry)
      : Option.none(),
  })
}

export { recordReviewFromParts, recordReviewOf }
export type { RecordReview }
