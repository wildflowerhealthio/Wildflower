/**
 * A resolution memo: what resolving an import plan found for each record,
 * held by the objects it was found from, beside the instant and the plan's
 * records it was found under. Resolving a plan again gives back the same
 * object for each record nothing it is resolved from has changed for.
 * Resolve reads it through the memo for one plan ({@link ForPlan}).
 *
 * @packageDocumentation
 */
import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { WeakTupleMap } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, type DateTime, HashMap, Option } from 'effect'

import {
  type ImportPlan,
  RecordKeyed,
  type PlanEntry,
  type RecordKey,
  RecordReviewed,
} from '../../domain/index.ts'
import { type Contribution, MergeSequence } from '../../merging/index.ts'
import * as ExistingWrites from './existing-writes.ts'
import * as PlanResolution from './plan-resolution.ts'
import * as RecordKeyIndex from './record-key-index.ts'
import * as ReferenceTable from './reference-table.ts'

/**
 * The memo of one plan's resolution at one instant.
 *
 * - `reachableRecordKeysFound`: by a resource, the keys of the records it can
 *   reach ({@link reachableRecordKeysOf}).
 * - `landedRecordsFound`: by an entry, then the entries of the records its
 *   resource as reviewed can reach, the record landed.
 * - `existingWritesFound`: by the contributions to one existing record in
 *   merge order, then the entries of the records the existing record can
 *   reach, what is written for it. A contribution is never an entry, so
 *   where the one list ends and the other starts is never in doubt.
 * - `resolvedRecordsFound`: each record resolved, by its landed record and
 *   what is written for it, when something is.
 * - `unneededRecordsFound`: each record resolved as unneeded, by its landed
 *   record. It is a table of its own: a record left out as unneeded and one
 *   that links to its existing record with nothing written are both held
 *   by the landed record alone, so in one table they would share a key.
 *
 * @remarks
 * Like the plan's differences memo, a value that is filled as it is read:
 * every key is made of objects that never change, and the same objects
 * always give the same value. The instant and the plan's records are not
 * in any key: the memo is made with them ({@link of}), and a plan it is
 * read with is that plan with other choices.
 */
interface Type {
  readonly resolvesAt: DateTime.DateTime
  readonly recordKeyIndex: RecordKeyIndex.Type
  readonly reachableRecordKeysFound: WeakTupleMap.Type<
    readonly [FhirResource],
    readonly RecordKey.Type[]
  >
  readonly namedRecordKeysFound: WeakTupleMap.Type<
    readonly [FhirResource],
    RecordKeyIndex.NamedRecordKeys
  >
  readonly landedRecordsFound: WeakTupleMap.Type<
    readonly [PlanEntry.Type, ...PlanEntry.Type[]],
    PlanResolution.LandedRecord
  >
  readonly existingWritesFound: WeakTupleMap.Type<
    readonly [Contribution.Type, ...(Contribution.Type | PlanEntry.Type)[]],
    Option.Option<ExistingWrites.Write>
  >
  readonly resolvedRecordsFound: WeakTupleMap.Type<
    readonly [PlanResolution.LandedRecord, ...FhirResourceWithId[]],
    PlanResolution.ResolvedRecord
  >
  readonly unneededRecordsFound: WeakTupleMap.Type<
    readonly [PlanResolution.LandedRecord],
    PlanResolution.ResolvedRecord
  >
}

/**
 * The memo of `plan`'s resolution at `resolvesAt`, nothing found yet.
 *
 * @remarks
 * The caller keeps one rule: a plan resolved by this memo is `plan` with
 * other choices or edits (`ImportPlan.choose`, `reset`, `setEdit`), so its
 * records are `plan`'s. A read again makes a new memo.
 */
const of = (resolvesAt: DateTime.DateTime, plan: ImportPlan.Type): Type => ({
  resolvesAt,
  recordKeyIndex: RecordKeyIndex.fromPlan(plan),
  reachableRecordKeysFound: WeakTupleMap.make(),
  namedRecordKeysFound: WeakTupleMap.make(),
  landedRecordsFound: WeakTupleMap.make(),
  existingWritesFound: WeakTupleMap.make(),
  resolvedRecordsFound: WeakTupleMap.make(),
  unneededRecordsFound: WeakTupleMap.make(),
})

/**
 * The keys of the records `resource` can reach
 * (`RecordKeyIndex.reachableFrom`): the ones `memo` holds for it.
 * When it holds none, they are found and held there.
 */
const reachableRecordKeysOf = (memo: Type, resource: FhirResource): readonly RecordKey.Type[] =>
  WeakTupleMap.getOrInsertComputed(memo.reachableRecordKeysFound, [resource], () =>
    RecordKeyIndex.reachableFrom(memo.recordKeyIndex, resource)
  )

/**
 * The key of the record each reference of `resource` names, by its path
 * (`RecordKeyIndex.namedRecordKeysIn`): the ones `memo` holds for it.
 * When it holds none, they are found and held there.
 */
const namedRecordKeysOf = (memo: Type, resource: FhirResource): RecordKeyIndex.NamedRecordKeys =>
  WeakTupleMap.getOrInsertComputed(memo.namedRecordKeysFound, [resource], () =>
    RecordKeyIndex.namedRecordKeysIn(memo.recordKeyIndex, resource)
  )

/**
 * The memo for one plan: a memo pointed at one plan as it now stands, with
 * that plan's reference table (`landReferences`) and its entries by their
 * records' keys. It is what the memo's tables are read through
 * ({@link landedRecordOf}, {@link writeOfMergeSequence},
 * {@link resolvedRecordOf}, {@link unneededRecordOf}).
 *
 * @remarks
 * The memo itself is made once per read ({@link of}) and outlives every
 * choice. A memo for one plan is made once per resolving
 * ({@link forPlan}), for the plan with its choices and edits as they now
 * stand: the table and the entries change with them.
 */
interface ForPlan {
  readonly memo: Type
  readonly table: ReferenceTable.Type
  readonly entriesByKey: HashMap.HashMap<RecordKey.Type, PlanEntry.Type>
}

/**
 * `memo` for `plan` ({@link ForPlan}).
 *
 * @param memo - The memo of the plan `plan` is with other choices or edits
 *   ({@link of})
 * @param plan - The plan as it now stands
 * @param table - Where a reference to each record of `plan` lands
 *   (`landReferences`), which Resolve decides
 */
const forPlan = (memo: Type, plan: ImportPlan.Type, table: ReferenceTable.Type): ForPlan => ({
  memo,
  table,
  entriesByKey: HashMap.fromIterable(
    plan.entries.map((entry) => [RecordKeyed.keyOf(entry), entry] as const)
  ),
})

/** The plan's entries of the records `resource` can reach ({@link reachableRecordKeysOf}). */
const reachableEntriesOf = (
  { memo, entriesByKey }: ForPlan,
  resource: FhirResource
): readonly PlanEntry.Type[] =>
  Arr.filterMap(reachableRecordKeysOf(memo, resource), (key) => HashMap.get(entriesByKey, key))

/**
 * `entry`'s record landed (`PlanResolution.makeLandedRecord`): its
 * resource as reviewed resolved by the plan's reference table, each
 * reference beside the record it names ({@link namedRecordKeysOf}). It is
 * the one the memo holds for it (`landedRecordsFound`), the same object
 * while what it is held by stays the same.
 */
const landedRecordOf = (
  memoForPlan: ForPlan,
  entry: PlanEntry.Type
): PlanResolution.LandedRecord => {
  const reviewed = RecordReviewed.reviewedResourceOf(entry)
  return WeakTupleMap.getOrInsertComputed(
    memoForPlan.memo.landedRecordsFound,
    [entry, ...reachableEntriesOf(memoForPlan, reviewed)],
    () =>
      PlanResolution.makeLandedRecord(
        entry,
        namedRecordKeysOf(memoForPlan.memo, reviewed),
        ReferenceTable.resolve(memoForPlan.table, reviewed)
      )
  )
}

/**
 * What is written for the existing record `mergeSequence` goes to, its
 * links landed by the plan's reference table
 * (`ExistingWrites.writeOfOneExisting`). It is the one the memo holds for
 * it (`existingWritesFound`).
 */
const writeOfMergeSequence = (
  memoForPlan: ForPlan,
  mergeSequence: MergeSequence.Type
): Option.Option<ExistingWrites.Write> =>
  WeakTupleMap.getOrInsertComputed(
    memoForPlan.memo.existingWritesFound,
    [...mergeSequence, ...reachableEntriesOf(memoForPlan, MergeSequence.existingOf(mergeSequence))],
    () => ExistingWrites.writeOfOneExisting(memoForPlan.table, mergeSequence)
  )

/**
 * The record of `landed` resolved, `written` written for it
 * (`PlanResolution.makeResolvedRecord`). It is the one the memo holds for
 * them (`resolvedRecordsFound`), the same object while neither changes.
 *
 * @remarks
 * It reads the memo alone, and takes the memo for one plan as the other
 * readers do, so Resolve reads every table through the one value.
 */
const resolvedRecordOf = (
  { memo }: ForPlan,
  landed: PlanResolution.LandedRecord,
  written: Option.Option<FhirResourceWithId>
): PlanResolution.ResolvedRecord =>
  WeakTupleMap.getOrInsertComputed(
    memo.resolvedRecordsFound,
    [landed, ...Option.toArray(written)],
    () => PlanResolution.makeResolvedRecord(landed, written)
  )

/**
 * The record of `landed` resolved as unneeded
 * (`PlanResolution.makeUnneededRecord`). It is the one the memo holds for
 * it (`unneededRecordsFound`), the same object while `landed` is.
 *
 * @remarks
 * An unneeded record is made from its landed record and nothing else, so
 * the landed record is the whole of what it is held by. Like
 * {@link resolvedRecordOf}, it reads the memo alone.
 */
const unneededRecordOf = (
  { memo }: ForPlan,
  landed: PlanResolution.LandedRecord
): PlanResolution.ResolvedRecord =>
  WeakTupleMap.getOrInsertComputed(memo.unneededRecordsFound, [landed], () =>
    PlanResolution.makeUnneededRecord(landed)
  )

export {
  forPlan,
  landedRecordOf,
  of,
  reachableRecordKeysOf,
  resolvedRecordOf,
  unneededRecordOf,
  writeOfMergeSequence,
}
export type { ForPlan, Type }
