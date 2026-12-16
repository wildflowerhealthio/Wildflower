/**
 * A contributions memo: what each entry of a plan contributes, as the walk
 * in merge order reads it, and each existing record with a merge sequence
 * of those contributions applied. The same entry gives back the same
 * contribution, and the same contributions the same record, without being
 * made again.
 *
 * @packageDocumentation
 */
import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { WeakTupleMap } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, type Option, type Record } from 'effect'

import * as Contribution from './contribution.ts'
import * as MergeSequence from './merge-sequence.ts'
import type * as PlanEntry from './plan-entry.ts'
import * as RecordReviewed from './record-reviewed.ts'

/**
 * What each entry contributes, and each existing record with a merge
 * sequence applied. Each key's objects are compared by identity.
 *
 * - `contributionsFound`: each entry's contribution, by the entry; `None`
 *   for an entry whose record merges nowhere.
 * - `appliedFound`: the existing record with a merge sequence's
 *   contributions applied, not yet rebuilt (`MergeSequence.Applied`), by
 *   the sequence's contributions in merge order. Each is made from the one
 *   held for the sequence without its last contribution.
 * - `existingWithContributionsAppliedFound`: the existing record rebuilt
 *   from that, by the same key.
 * - `fieldsFound`: each resource a merge sequence takes fields from or is
 *   rebuilt on, encoded (`MergeSequence.fieldsOf`), by the resource.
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
  readonly appliedFound: WeakTupleMap.Type<MergeSequence.Type, MergeSequence.Applied>
  readonly existingWithContributionsAppliedFound: WeakTupleMap.Type<
    MergeSequence.Type,
    FhirResourceWithId
  >
  readonly fieldsFound: WeakTupleMap.Type<
    readonly [resource: FhirResource],
    Record.ReadonlyRecord<string, unknown>
  >
}

/** A memo with nothing found yet. */
const make = (): Type => ({
  contributionsFound: WeakTupleMap.make(),
  appliedFound: WeakTupleMap.make(),
  existingWithContributionsAppliedFound: WeakTupleMap.make(),
  fieldsFound: WeakTupleMap.make(),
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

/** `resource`'s fields as `memo` holds them, else encoded (`MergeSequence.fieldsOf`) and held there. */
const fieldsReaderOf =
  (memo: Type): MergeSequence.FieldsReader =>
  (resource) =>
    WeakTupleMap.getOrInsertComputed(memo.fieldsFound, [resource], () =>
      MergeSequence.fieldsOf(resource)
    )

/**
 * `mergeSequence`'s contributions applied to its existing record, not yet
 * rebuilt: the one `memo` holds for them, else its last contribution
 * applied (`MergeSequence.withContributionApplied`) to the one for the
 * contributions before it, and held there. So a merge sequence one
 * contribution longer than one already applied costs one contribution.
 */
const appliedOf = (memo: Type, mergeSequence: MergeSequence.Type): MergeSequence.Applied =>
  WeakTupleMap.getOrInsertComputed(memo.appliedFound, mergeSequence, () => {
    const contribution = Arr.lastNonEmpty(mergeSequence)
    const ahead = Arr.initNonEmpty(mergeSequence)
    return MergeSequence.withContributionApplied(
      fieldsReaderOf(memo),
      Arr.isNonEmptyReadonlyArray(ahead)
        ? appliedOf(memo, ahead)
        : MergeSequence.nothingAppliedTo(contribution.existing),
      contribution
    )
  })

/**
 * The existing record `mergeSequence`'s contributions go to, with them
 * applied (`MergeSequence.existingWithContributionsAppliedFrom`, from
 * {@link appliedOf}): the one `memo` holds for those contributions, else
 * built and held there. So the same contributions give back the same
 * object, and each resource is encoded once, whatever number of merge
 * sequences it is in.
 */
const existingWithContributionsApplied = (
  memo: Type,
  mergeSequence: MergeSequence.Type
): FhirResourceWithId =>
  WeakTupleMap.getOrInsertComputed(memo.existingWithContributionsAppliedFound, mergeSequence, () =>
    MergeSequence.existingWithContributionsAppliedFrom(
      fieldsReaderOf(memo),
      appliedOf(memo, mergeSequence)
    )
  )

export { contributionIfMergeOf, existingWithContributionsApplied, make }
export type { Type }
