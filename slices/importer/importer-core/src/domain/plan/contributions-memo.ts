/**
 * A contributions memo: what each entry of a plan contributes, as the walk
 * in merge order reads it, and each record merged into with a merge
 * sequence of those contributions applied. The same entry gives back the same
 * contribution, and the same contributions the same record, without being
 * made again.
 *
 * @packageDocumentation
 */
import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { WeakTupleMap } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, MutableHashMap, Option, pipe, type Record } from 'effect'

import * as Contribution from './contribution.ts'
import * as MergeSequence from './merge-sequence.ts'
import * as PlanEntry from './plan-entry.ts'
import * as RecordChoice from './record-choice.ts'
import * as RecordReviewed from './record-reviewed.ts'

/**
 * What each entry contributes, and each record merged into with a merge
 * sequence applied. Each key's objects are compared by identity.
 *
 * - `newRecordsFound`: an entry's record under its id if saved as new, by
 *   its resource as reviewed, then by that id.
 * - `contributionsFound`: each entry's contribution, by the entry and, for
 *   a merge into an incoming record, that one's entry.
 * - `appliedFound`: the record merged into with a merge sequence's
 *   contributions applied, not yet rebuilt (`MergeSequence.Applied`), by
 *   the sequence's contributions in merge order. Each is made from the one
 *   held for the sequence without its last contribution.
 * - `intoWithContributionsAppliedFound`: the record merged into rebuilt
 *   from that, by the same key.
 * - `fieldsFound`: each resource a merge sequence takes fields from or is
 *   rebuilt on, encoded (`MergeSequence.fieldsOf`), by the resource.
 *
 * @remarks
 * A mutable value: {@link newRecordOf}, {@link contributionIfMergeOf} and
 * {@link intoWithContributionsApplied} fill it as they read it. That is
 * sound because a key's objects are never changed once made, and each
 * value is a function of its key alone. So a value found once stays right,
 * for any plan. The entry of the incoming record another merges into
 * is in its contribution's key, because the reviewer can edit it while the
 * entry stays the same object.
 */
interface Type {
  readonly newRecordsFound: WeakTupleMap.Type<
    readonly [reviewedResource: FhirResource],
    MutableHashMap.MutableHashMap<string, FhirResourceWithId>
  >
  readonly contributionsFound: WeakTupleMap.Type<
    readonly [entry: PlanEntry.Type, ...mergedInto: PlanEntry.Type[]],
    Contribution.Type
  >
  readonly appliedFound: WeakTupleMap.Type<MergeSequence.Type, MergeSequence.Applied>
  readonly intoWithContributionsAppliedFound: WeakTupleMap.Type<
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
  newRecordsFound: WeakTupleMap.make(),
  contributionsFound: WeakTupleMap.make(),
  appliedFound: WeakTupleMap.make(),
  intoWithContributionsAppliedFound: WeakTupleMap.make(),
  fieldsFound: WeakTupleMap.make(),
})

/**
 * `entry`'s resource as reviewed (`RecordReviewed.reviewedResourceOf`) under
 * its id if saved as new: the record another incoming record merges into.
 * The one `memo` holds for the resource and the id, else made and held
 * there, so an entry whose choice changes and changes back gives the same
 * object.
 */
const newRecordOf = (memo: Type, entry: PlanEntry.Type): FhirResourceWithId => {
  const reviewedResource = RecordReviewed.reviewedResourceOf(entry)
  const idIfSavedAsNew = PlanEntry.idIfSavedAsNew(entry)
  const newRecordsById = WeakTupleMap.getOrInsertComputed(
    memo.newRecordsFound,
    [reviewedResource],
    () => MutableHashMap.empty()
  )
  const held = MutableHashMap.get(newRecordsById, idIfSavedAsNew)
  if (Option.isSome(held)) return held.value
  const newRecord = { ...reviewedResource, id: idIfSavedAsNew }
  MutableHashMap.set(newRecordsById, idIfSavedAsNew, newRecord)
  return newRecord
}

/**
 * What `entry`'s record contributes to the record it merges into, bringing
 * its resource as reviewed (`Contribution.fromMerge`,
 * `RecordReviewed.reviewedResourceOf`): the one `memo` holds, else made and
 * held there. `mergedInto` is the entry of the incoming record it merges
 * into in force (`ImportPlan.entryMergedIntoOf`); with none, the record is
 * the existing one its choice names. `None` when it merges into neither.
 *
 * @remarks
 * The contribution the walk in merge order adds for an entry. Resolve's
 * bring the resource with its references resolved, and are not these.
 */
const contributionIfMergeOf = (
  memo: Type,
  entry: PlanEntry.Type,
  mergedInto: Option.Option<PlanEntry.Type>
): Option.Option<Contribution.Type> =>
  Option.flatMap(RecordReviewed.effectiveChoiceIfMerge(entry), (merge) =>
    pipe(
      mergedInto,
      Option.map((intoEntry) => ({
        merge: Contribution.mergeAsCounted(merge, intoEntry),
        into: newRecordOf(memo, intoEntry),
      })),
      Option.orElse(() =>
        Option.map(RecordChoice.existingIfMerge(merge), (into) => ({ merge, into }))
      ),
      Option.map((counted) =>
        WeakTupleMap.getOrInsertComputed(
          memo.contributionsFound,
          [entry, ...Option.toArray(mergedInto)],
          () =>
            Contribution.fromMerge(
              entry,
              counted.merge,
              counted.into,
              RecordReviewed.reviewedResourceOf(entry)
            )
        )
      )
    )
  )

/** `resource`'s fields as `memo` holds them, else encoded (`MergeSequence.fieldsOf`) and held there. */
const fieldsReaderOf =
  (memo: Type): MergeSequence.FieldsReader =>
  (resource) =>
    WeakTupleMap.getOrInsertComputed(memo.fieldsFound, [resource], () =>
      MergeSequence.fieldsOf(resource)
    )

/**
 * `mergeSequence`'s contributions applied to the record merged into, not yet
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
        : MergeSequence.nothingAppliedTo(contribution.into),
      contribution
    )
  })

/**
 * The record `mergeSequence`'s contributions go to, with them
 * applied (`MergeSequence.intoWithContributionsAppliedFrom`, from
 * {@link appliedOf}): the one `memo` holds for those contributions, else
 * built and held there. So the same contributions give back the same
 * object, and each resource is encoded once, whatever number of merge
 * sequences it is in.
 */
const intoWithContributionsApplied = (
  memo: Type,
  mergeSequence: MergeSequence.Type
): FhirResourceWithId =>
  WeakTupleMap.getOrInsertComputed(memo.intoWithContributionsAppliedFound, mergeSequence, () =>
    MergeSequence.intoWithContributionsAppliedFrom(
      fieldsReaderOf(memo),
      appliedOf(memo, mergeSequence)
    )
  )

export { contributionIfMergeOf, intoWithContributionsApplied, make, newRecordOf }
export type { Type }
