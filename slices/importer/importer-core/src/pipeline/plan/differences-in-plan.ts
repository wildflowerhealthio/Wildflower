/**
 * Differences in a plan: what merging a record of an import plan into an
 * existing record would change, given the choices made so far in the plan,
 * for every record and each existing record it could merge into at once, or
 * for one record and one existing record.
 *
 * @packageDocumentation
 */
import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Equal, HashMap, Option } from 'effect'

import * as Memo from '../../memo.ts'
import type * as RecordKey from '../4-group/record-key.ts'
import type * as ExistingRecord from '../5-match/existing-record.ts'
import type * as Difference from '../merging/difference.ts'
import type * as ComparableReferences from '../merging/differences-of/comparable-references.ts'
import { differencesOf } from '../merging/differences-of/differences-of.ts'
import { foldInMergeOrder } from '../merging/fold-in-merge-order.ts'
import * as KeptRecords from '../merging/kept-records.ts'
import type * as ImportPlan from './import-plan.ts'
import * as PlannedRecord from './planned-record.ts'

/**
 * The two records a merge would compare, as they are, beside their
 * differences (`differencesOf`).
 *
 * @remarks
 * `incoming` and `kept` are the records compared, not the forms their
 * references were compared in, so a caller reads field values off them by a
 * difference's field, and the identifiers the merge would add as
 * `IdentifierUnion.missingFrom(kept's identifiers, incoming)`.
 */
interface DifferencesInPlan {
  /** The record as reviewed (`PlannedRecord.reviewedResourceOf`). */
  readonly incoming: FhirResource
  /** The existing record as the records ahead of it in merge order leave it. */
  readonly kept: FhirResourceWithId
  readonly differences: readonly Difference.Type[]
}

/**
 * The differences of `planned` from `existing` as `keptRecords`, the kept
 * records the records ahead of it in merge order leave, leave it: the record
 * as reviewed against `existing` as merged (`KeptRecords.asMergedIn`), its
 * references compared by `comparableReferences`.
 *
 * @remarks
 * A step of the fold over a plan in merge order (`foldInMergeOrder`), for
 * this file's functions and `carryChoices`.
 */
const differencesFromKept = (
  comparableReferences: ComparableReferences.Type,
  keptRecords: KeptRecords.Type,
  planned: PlannedRecord.Type,
  existing: FhirResourceWithId
): DifferencesInPlan => {
  const incoming = PlannedRecord.reviewedResourceOf(planned)
  const kept = KeptRecords.asMergedIn(keptRecords, existing)
  return { incoming, kept, differences: differencesOf(incoming, kept, comparableReferences) }
}

/**
 * An existing record a record of the plan could merge into
 * (`PlannedRecord.existingRecordsOf`): its server resource, how the plan
 * knows of it, and what merging into it would change given the plan's
 * choices.
 */
interface PossibleMerge {
  readonly existing: FhirResourceWithId
  readonly knownBy: ExistingRecord.KnownBy
  readonly inPlan: DifferencesInPlan
}

/** The possible merges of each record of a plan that has an existing record, by its key. */
type PossibleMerges = HashMap.HashMap<RecordKey.Type, readonly PossibleMerge[]>

/**
 * Each possible merge, by its existing record, its incoming and kept
 * resources and its differences, then, as a string, how the plan knows of
 * the existing record.
 *
 * @remarks
 * One of the module's two mutable values, its memos, private to it and
 * written only by {@link possibleMergeOf}.
 */
const possibleMergesWorkedOut = Memo.make<PossibleMerge>()

/**
 * The possible merge into `existing`, known by `knownBy`, with what
 * merging into it would change: the same object each time for the same
 * existing record, the same way the plan knows of it, and the same incoming
 * resource, kept resource and differences.
 */
const possibleMergeOf = (
  existing: FhirResourceWithId,
  knownBy: ExistingRecord.KnownBy,
  { incoming, kept, differences }: DifferencesInPlan
): PossibleMerge =>
  Memo.getOrWorkOut(
    possibleMergesWorkedOut,
    [existing, incoming, kept, differences, JSON.stringify(knownBy)],
    () => ({ existing, knownBy, inPlan: { incoming, kept, differences } })
  )

/**
 * Each record's possible merges, by each of them in order.
 *
 * @remarks
 * One of the module's two mutable values, its memos, private to it and
 * written only by {@link possibleMergesInOrder}.
 */
const possibleMergeLists = Memo.make<readonly PossibleMerge[]>()

/** `merges`, the same array each time for the same possible merges in the same order. */
const possibleMergesInOrder = (
  merges: Arr.NonEmptyReadonlyArray<PossibleMerge>
): readonly PossibleMerge[] => Memo.getOrWorkOut(possibleMergeLists, merges, () => merges)

/**
 * The possible merges of every record of `plan` that has an existing record
 * it could merge into (`PlannedRecord.existingRecordsOf`): each such
 * existing record, in that order, with how the plan knows of it and the
 * differences of the record from it given the plan's choices, exactly as
 * {@link differencesInPlan} gives them, all in one fold over the plan in
 * merge order (`foldInMergeOrder`). A record with no existing record has no
 * entry.
 *
 * @remarks
 * A possible merge is the same object each time for the same existing
 * record, the same way the plan knows of it, and the same incoming resource,
 * kept resource and differences; a record's list is the same array for the
 * same possible merges in the same order. So once one record's choice
 * changes, a record whose resource as reviewed, existing records and kept
 * records as the records ahead of it leave them are as they were keeps its
 * list. The map is a new one for each plan.
 */
const possibleMergesOf = (plan: ImportPlan.Type): PossibleMerges => {
  /** `planned`'s possible merges against the kept records ahead of it, beside it merging by its choice. */
  const possibleMergesNext = (
    keptRecords: KeptRecords.Type,
    planned: PlannedRecord.Type
  ): readonly [readonly PossibleMerge[], PlannedRecord.Type] => [
    PlannedRecord.existingRecordsOf(planned).map(({ resource, knownBy }) =>
      possibleMergeOf(
        resource,
        knownBy,
        differencesFromKept(plan.comparableReferences, keptRecords, planned, resource)
      )
    ),
    planned,
  ]
  return HashMap.fromIterable(
    Arr.filterMap(
      Arr.zip(plan.records, foldInMergeOrder(plan.records, possibleMergesNext)),
      ([{ record }, possibleMerges]) =>
        Arr.isNonEmptyReadonlyArray(possibleMerges)
          ? Option.some([record.key, possibleMergesInOrder(possibleMerges)] as const)
          : Option.none()
    )
  )
}

/**
 * The differences of the record of `plan` under `key` from `existing`, a
 * record it could merge into, given the choices made so far in the plan.
 *
 * @param plan - The plan, the reviewer's choices made
 * @param key - The key of the record merged in
 * @param existing - The record it would merge into: any server record,
 *   such as one the reviewer picked that is not among its existing records
 *   ({@link possibleMergesOf} gives those)
 * @returns The record as reviewed (`incoming`), `existing` as the records
 *   ahead of it in merge order leave it (`kept`), and the differences
 *   between them; `None` when `plan` holds no record under `key`
 *
 * @remarks
 * Each record ahead of it in merge order (`IncomingRecord.mergeOrder`, then
 * plan order) merges into `existing` by its effective choice, the
 * reviewer's else the suggestion's, with its reviewed resource, as the fold
 * over the plan in merge order makes them (`foldInMergeOrder`); the record
 * itself and the records after it never do. References compare by what they
 * name, by the comparable references the plan holds, as `suggestPlan`
 * compares them.
 */
const differencesInPlan = (
  plan: ImportPlan.Type,
  key: RecordKey.Type,
  existing: FhirResourceWithId
): Option.Option<DifferencesInPlan> => {
  /** The differences of the record under `key` when the fold reaches it, nothing for any other. */
  const differencesAtKey = (
    keptRecords: KeptRecords.Type,
    planned: PlannedRecord.Type
  ): readonly [Option.Option<DifferencesInPlan>, PlannedRecord.Type] => [
    Equal.equals(planned.record.key, key)
      ? Option.some(differencesFromKept(plan.comparableReferences, keptRecords, planned, existing))
      : Option.none(),
    planned,
  ]
  return Arr.head(Arr.getSomes(foldInMergeOrder(plan.records, differencesAtKey)))
}

export { differencesFromKept, differencesInPlan, possibleMergesOf }
export type { DifferencesInPlan, PossibleMerge, PossibleMerges }
