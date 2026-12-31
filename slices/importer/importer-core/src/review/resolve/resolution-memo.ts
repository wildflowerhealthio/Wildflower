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
import { Array as Arr, type DateTime, Option } from 'effect'

import {
  ImportPlan,
  type IncomingRecord,
  OnePerRecord,
  type PlanEntry,
  type RecordKey,
  RecordReviewed,
  type Contribution,
  MergeSequence,
  RecordKeyIndex,
} from '../../domain/index.ts'
import * as ExistingWrites from './existing-writes.ts'
import * as NewRecordWrites from './new-record-writes.ts'
import * as PlanResolution from './plan-resolution.ts'
import * as ReferenceTable from './reference-table.ts'
import * as ReferenceTarget from './reference-target.ts'

/**
 * The memo of one plan's resolution at one instant.
 *
 * - `reachableRecordKeysFound`: by a resource, then the record that holds it
 *   when one does, the keys of the records it can reach
 *   ({@link reachableRecordKeysOf}). `namedRecordKeysFound`, held the same
 *   way: the key of the record each of its references names.
 * - `canonicalTargetsByRecord`: by a record, its canonical targets: the
 *   one object kept for every target of the record that says the same
 *   thing ({@link canonicalTargetOf}).
 * - `canonicalTargetsByEntry`: by an entry, then the terminal entry of
 *   its record when that is another one, its record's canonical target
 *   ({@link canonicalTargetOf}).
 * - `landedRecordsFound`: by an entry, then the terminal entry of its
 *   record when that is another one, then the target of each record its
 *   resource as reviewed can reach, the record landed. An entry is never a
 *   target, so where the one list ends and the other starts is never in
 *   doubt.
 * - `existingWritesFound`: by the contributions to one existing record in
 *   merge order, then the target of each record the existing record can
 *   reach, what is written for it. A contribution is never a target, so
 *   where the one list ends and the other starts is never in doubt.
 * - `newRecordWritesFound`: by the landed record of a record saved as new,
 *   then those of the records combined into it in merge order, what is written
 *   for it when they add an identifier.
 * - `resolvedRecordsFound`: each record resolved, by its landed record and
 *   what is written for the record it is written as, when something is: the
 *   server record it goes into, or its own new record with the identifiers
 *   of the records combined into it.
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
 *
 * `canonicalTargetsByRecord` is the one table whose values grow: a
 * record's list gains each target it has that says something new. So a
 * record's target is one object while it says the same thing, whatever the
 * record's entry, and a key that ends in targets stays the same while
 * where each reachable record lands does.
 */
interface Type {
  readonly resolvesAt: DateTime.DateTime
  readonly recordKeyIndex: RecordKeyIndex.Type
  readonly reachableRecordKeysFound: WeakTupleMap.Type<
    readonly [FhirResource, ...IncomingRecord.Type[]],
    readonly RecordKey.Type[]
  >
  readonly namedRecordKeysFound: WeakTupleMap.Type<
    readonly [FhirResource, IncomingRecord.Type],
    RecordKeyIndex.NamedRecordKeys
  >
  readonly canonicalTargetsByRecord: WeakTupleMap.Type<
    readonly [IncomingRecord.Type],
    ReferenceTarget.Type[]
  >
  readonly canonicalTargetsByEntry: WeakTupleMap.Type<
    readonly [PlanEntry.Type, ...PlanEntry.Type[]],
    ReferenceTarget.Type
  >
  readonly landedRecordsFound: WeakTupleMap.Type<
    readonly [PlanEntry.Type, ...(PlanEntry.Type | ReferenceTarget.Type)[]],
    PlanResolution.LandedRecord
  >
  readonly newRecordWritesFound: WeakTupleMap.Type<
    readonly [PlanResolution.LandedRecord, ...PlanResolution.LandedRecord[]],
    Option.Option<NewRecordWrites.Write>
  >
  readonly existingWritesFound: WeakTupleMap.Type<
    readonly [Contribution.Type, ...(Contribution.Type | ReferenceTarget.Type)[]],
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
 * The memo of `plan`'s resolution at `resolvesAt`, nothing found yet. Its
 * record key index is the one `plan`'s record references hold
 * (`RecordReferences.Type`'s `recordKeyIndex`), made while the import was
 * planned.
 *
 * @remarks
 * The caller keeps one rule: a plan resolved by this memo is `plan` with
 * other choices or edits (`ImportPlan.choose`, `reset`, `setEdit`), so its
 * records are `plan`'s. A read again makes a new memo.
 */
const of = (resolvesAt: DateTime.DateTime, plan: ImportPlan.Type): Type => ({
  resolvesAt,
  recordKeyIndex: plan.recordReferences.recordKeyIndex,
  reachableRecordKeysFound: WeakTupleMap.make(),
  namedRecordKeysFound: WeakTupleMap.make(),
  canonicalTargetsByRecord: WeakTupleMap.make(),
  canonicalTargetsByEntry: WeakTupleMap.make(),
  landedRecordsFound: WeakTupleMap.make(),
  existingWritesFound: WeakTupleMap.make(),
  newRecordWritesFound: WeakTupleMap.make(),
  resolvedRecordsFound: WeakTupleMap.make(),
  unneededRecordsFound: WeakTupleMap.make(),
})

/**
 * The keys of the records `resource` can reach
 * (`RecordKeyIndex.reachableFrom`): the ones `memo` holds for it.
 * When it holds none, they are found and held there.
 *
 * @param holder - The record of the import that holds it; `None` for a
 *   server record's own
 */
const reachableRecordKeysOf = (
  memo: Type,
  holder: Option.Option<IncomingRecord.Type>,
  resource: FhirResource
): readonly RecordKey.Type[] =>
  WeakTupleMap.getOrInsertComputed(
    memo.reachableRecordKeysFound,
    [resource, ...Option.toArray(holder)],
    () => RecordKeyIndex.reachableFrom(memo.recordKeyIndex, holder, resource)
  )

/**
 * The key of the record each reference of `resource`, held by `holder`,
 * names, by its path (`RecordKeyIndex.namedRecordKeysIn`): the ones `memo` holds for it.
 * When it holds none, they are found and held there.
 */
const namedRecordKeysOf = (
  memo: Type,
  holder: IncomingRecord.Type,
  resource: FhirResource
): RecordKeyIndex.NamedRecordKeys =>
  WeakTupleMap.getOrInsertComputed(memo.namedRecordKeysFound, [resource, holder], () =>
    RecordKeyIndex.namedRecordKeysIn(memo.recordKeyIndex, Option.some(holder), resource)
  )

/**
 * The terminal entry of `entry`'s record in `plan`
 * (`ImportPlan.terminalEntryOf`) when that is another entry: none for a
 * record combined into no incoming record, and when there is none.
 *
 * @remarks
 * What a key gains for a record combined into an incoming record: what
 * becomes of it is read from that other entry, which can change while its
 * own stays the same object. A combined record with no terminal entry gains
 * nothing, and nothing is decided for it whatever else the plan holds, so its own entry is still all its key needs.
 */
const terminalEntryIfAnother = (
  plan: ImportPlan.Type,
  entry: PlanEntry.Type
): readonly PlanEntry.Type[] =>
  RecordReviewed.isCombinedIntoIncoming(entry)
    ? Option.toArray(ImportPlan.terminalEntryOf(plan, entry))
    : NO_OTHER_ENTRY

/** No terminal entry but the record's own: one list, so reading it for a record combined into none makes nothing. */
const NO_OTHER_ENTRY: readonly PlanEntry.Type[] = []

/**
 * The canonical target of `entry`'s record: its target at the memo's
 * instant (`ReferenceTarget.of`), as the one object the memo keeps for
 * every target of the record that says the same thing
 * (`ReferenceTarget.equivalence`). It is the one the memo holds for the
 * entry and its terminal entry in `plan`
 * (`canonicalTargetsByEntry`), so an entry a plan holds again is neither
 * asked its target nor compared.
 *
 * @remarks
 * `ReferenceTarget.of` builds a new object on every call, and the memo's
 * keys compare their parts by identity. So the memo keeps each record's
 * canonical targets (`canonicalTargetsByRecord`) and gives back the one
 * equivalent to the record's current target, which becomes canonical
 * itself when there is none. A record whose choice changes without
 * changing its target then keeps its target object, and the keys that end
 * in it ({@link landedRecordOf}, {@link writeOfMergeSequence}) stay the
 * same.
 *
 * Holding it by the entry gives back what the record's canonical targets
 * would: a target is a function of the memo's instant, the entry and the
 * its terminal entry, and a record's canonical targets only grow,
 * so the one found for an entry stays its canonical target.
 */
const canonicalTargetOf = (
  memo: Type,
  plan: ImportPlan.Type,
  entry: PlanEntry.Type
): ReferenceTarget.Type =>
  WeakTupleMap.getOrInsertComputed(
    memo.canonicalTargetsByEntry,
    [entry, ...terminalEntryIfAnother(plan, entry)],
    () => {
      const recordsCurrentTarget = ReferenceTarget.of(memo.resolvesAt, plan, entry)
      const recordsCanonicalTargets = WeakTupleMap.getOrInsertComputed(
        memo.canonicalTargetsByRecord,
        [entry.record],
        () => []
      )

      const equivalentCanonicalTarget = Arr.findFirst(recordsCanonicalTargets, (canonicalTarget) =>
        ReferenceTarget.equivalence(canonicalTarget, recordsCurrentTarget)
      )
      const hasCanonicalTarget = Option.isSome(equivalentCanonicalTarget)
      if (hasCanonicalTarget) {
        return equivalentCanonicalTarget.value
      }

      recordsCanonicalTargets.push(recordsCurrentTarget)
      return recordsCurrentTarget
    }
  )

/**
 * The memo for one plan: a memo pointed at one plan as it now stands, with
 * that plan's reference table (`landReferences`). It is what the memo's
 * tables are read through ({@link landedRecordOf},
 * {@link writeOfMergeSequence}, {@link resolvedRecordOf},
 * {@link unneededRecordOf}).
 *
 * @remarks
 * The memo itself is made once per read ({@link of}) and outlives every
 * choice. A memo for one plan is made once per resolving
 * ({@link forPlan}), for the plan with its choices and edits as they now
 * stand: the table changes with them.
 */
interface ForPlan {
  readonly memo: Type
  readonly plan: ImportPlan.Type
  readonly table: ReferenceTable.Type
}

/**
 * `memo` for one plan ({@link ForPlan}).
 *
 * @param memo - The memo `table` was landed through
 * @param plan - The plan, its choices made
 * @param table - Where a reference to each record of the plan lands
 *   (`landReferences`), which Resolve decides, each target its record's
 *   canonical one ({@link canonicalTargetOf})
 */
const forPlan = (memo: Type, plan: ImportPlan.Type, table: ReferenceTable.Type): ForPlan => ({
  memo,
  plan,
  table,
})

/**
 * The target of each record `resource`, held by `holder`, can reach
 * ({@link reachableRecordKeysOf}), in the plan's reference table, which
 * holds one for every record of the plan.
 */
const reachableTargetsOf = (
  { memo, table }: ForPlan,
  holder: Option.Option<IncomingRecord.Type>,
  resource: FhirResource
): readonly ReferenceTarget.Type[] =>
  Arr.filterMap(reachableRecordKeysOf(memo, holder, resource), (key) =>
    OnePerRecord.get(table.targets, key)
  )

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
  const holder = Option.some(entry.record)
  return WeakTupleMap.getOrInsertComputed(
    memoForPlan.memo.landedRecordsFound,
    [
      entry,
      ...terminalEntryIfAnother(memoForPlan.plan, entry),
      ...reachableTargetsOf(memoForPlan, holder, reviewed),
    ],
    () =>
      PlanResolution.makeLandedRecord(
        entry,
        ImportPlan.terminalEntryOf(memoForPlan.plan, entry),
        namedRecordKeysOf(memoForPlan.memo, entry.record, reviewed),
        ReferenceTable.resolve(memoForPlan.table, holder, reviewed)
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
    [
      ...mergeSequence,
      ...reachableTargetsOf(memoForPlan, Option.none(), MergeSequence.existingOf(mergeSequence)),
    ],
    () => ExistingWrites.writeOfOneExisting(memoForPlan.table, mergeSequence)
  )

/**
 * What is written for the record saved as new that landed as `newRecord`
 * once the records that landed as `combinedIn` are combined into it
 * (`NewRecordWrites.writeOf`); `None` when they add no identifier, and when
 * `newRecord` is not saved as new. It is the one the memo holds for them
 * (`newRecordWritesFound`).
 *
 * @param combinedIn - The landed records combined into it, in merge order
 */
const newRecordWriteOf = (
  { memo }: ForPlan,
  newRecord: PlanResolution.LandedRecord,
  combinedIn: readonly PlanResolution.LandedRecord[]
): Option.Option<NewRecordWrites.Write> =>
  WeakTupleMap.getOrInsertComputed(memo.newRecordWritesFound, [newRecord, ...combinedIn], () =>
    Option.flatMap(PlanResolution.newRecordIfSavedAsNew(newRecord), (savedAsNew) =>
      NewRecordWrites.writeOf(
        savedAsNew,
        Arr.filterMap(combinedIn, PlanResolution.combinationIntoNewOf).map(
          ({ resolvedResource }) => resolvedResource
        )
      )
    )
  )

/**
 * The record of `landed` resolved, `written` written for the record it is
 * written as (`PlanResolution.makeResolvedRecord`). It is the one the
 * memo holds for them (`resolvedRecordsFound`), the same object while
 * neither changes.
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
  canonicalTargetOf,
  forPlan,
  landedRecordOf,
  newRecordWriteOf,
  of,
  reachableRecordKeysOf,
  resolvedRecordOf,
  unneededRecordOf,
  writeOfMergeSequence,
}
export type { ForPlan, Type }
