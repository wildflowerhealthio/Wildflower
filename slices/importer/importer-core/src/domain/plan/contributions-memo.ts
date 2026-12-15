/**
 * A contributions memo: what each entry of a plan contributes, as the walk
 * in merge order reads it, and each existing record with a merge sequence
 * of those contributions applied. The same entry gives back the same
 * contribution, and the same contributions the same record, without being
 * made again.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { WeakTupleMap } from '@wildflowerhealthio/kitchen-sink'
import type { Option } from 'effect'

import * as Contribution from './contribution.ts'
import * as MergeSequence from './merge-sequence.ts'
import type * as PlanEntry from './plan-entry.ts'
import * as RecordReviewed from './record-reviewed.ts'

/**
 * What each entry contributes, and each existing record with a merge
 * sequence applied. `contributionsFound` holds each entry's contribution by
 * the entry, `None` for an entry whose record merges nowhere.
 * `existingWithContributionsAppliedFound` holds the existing record with a
 * merge sequence applied by the sequence's contributions, in merge order.
 * Each key's objects are compared by identity.
 *
 * @remarks
 * A mutable value: {@link contributionIfMergeOf} and
 * {@link existingWithContributionsApplied} fill it as they read it. That is
 * sound because a key's objects are never changed once made, and each
 * value is a function of its key alone. So a value found once stays right,
 * for any plan.
 */
interface Type {
  readonly contributionsFound: WeakTupleMap.Type<
    readonly [entry: PlanEntry.Type],
    Option.Option<Contribution.Type>
  >
  readonly existingWithContributionsAppliedFound: WeakTupleMap.Type<
    MergeSequence.Type,
    FhirResourceWithId
  >
}

/** A memo with nothing found yet. */
const make = (): Type => ({
  contributionsFound: WeakTupleMap.make(),
  existingWithContributionsAppliedFound: WeakTupleMap.make(),
})

/**
 * What `entry`'s record contributes by its effective choice, bringing its
 * resource as reviewed (`Contribution.fromEntryIfMerge`,
 * `RecordReviewed.reviewedResourceOf`): the one `memo` holds for `entry`,
 * else made and held there. `None` when the choice is not a merge, or
 * there is no choice.
 *
 * @remarks
 * The contribution the walk in merge order adds for an entry. Resolve's
 * bring the resource with its references resolved, and are not these.
 */
const contributionIfMergeOf = (
  memo: Type,
  entry: PlanEntry.Type
): Option.Option<Contribution.Type> =>
  WeakTupleMap.getOrInsertComputed(memo.contributionsFound, [entry], () =>
    Contribution.fromEntryIfMerge(entry, RecordReviewed.reviewedResourceOf(entry))
  )

/**
 * The existing record `mergeSequence`'s contributions go to, with them
 * applied (`MergeSequence.existingWithContributionsApplied`): the one
 * `memo` holds for those contributions, else built and held there. So the
 * same contributions give back the same object.
 */
const existingWithContributionsApplied = (
  memo: Type,
  mergeSequence: MergeSequence.Type
): FhirResourceWithId =>
  WeakTupleMap.getOrInsertComputed(
    memo.existingWithContributionsAppliedFound,
    mergeSequence,
    MergeSequence.existingWithContributionsApplied
  )

export { contributionIfMergeOf, existingWithContributionsApplied, make }
export type { Type }
