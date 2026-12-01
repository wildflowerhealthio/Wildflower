/**
 * Comparisons: what merging an incoming record into an existing record
 * would change, with the contributions ahead of it applied. The incoming
 * side is the resource of the record's entry as reviewed: the reviewer's
 * edit, else the record's resource. The plan's possible merges hold one for
 * every entry and each existing record its record could merge into.
 * {@link comparisonIn} gives one for one entry and any existing record.
 *
 * @packageDocumentation
 */
import {
  type FhirResource,
  type FhirResourceWithId,
  sameStoredResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Equal, HashMap, Option } from 'effect'

import type * as RecordKey from '../4-group/record-key.ts'
import type * as ExistingRecord from '../5-match/existing-record.ts'
import * as Contributions from '../merging/contributions.ts'
import type * as Difference from '../merging/difference.ts'
import * as DifferencesMemo from '../merging/differences-of/differences-memo.ts'
import { contributionsAheadOfEach } from '../merging/walk-in-merge-order.ts'
import type * as ImportPlan from './import-plan.ts'
import * as PlanEntry from './plan-entry.ts'

/**
 * One incoming resource against one existing record with the contributions
 * ahead of it applied, and their differences (`differencesOf`).
 *
 * @remarks
 * `incoming` and `existingWithContributionsApplied` are the resources
 * compared, not the forms their references were compared in. So a caller
 * reads field values off them by a difference's field. It reads the
 * identifiers the merge would add as `IdentifierUnion.missingFrom` of the
 * existing record's identifiers and `incoming`.
 */
interface Comparison {
  /** The incoming record's resource as reviewed (`PlanEntry.reviewedResourceOf`). */
  readonly incoming: FhirResource
  /** The existing record with the contributions ahead of the incoming record in merge order applied. */
  readonly existingWithContributionsApplied: FhirResourceWithId
  readonly differences: readonly Difference.Type[]
}

/**
 * `entry`'s resource as reviewed, compared with `existing`.
 * `contributionsAhead` are the contributions ahead of `entry`'s record in
 * merge order, and they are applied to `existing` first
 * (`Contributions.withContributionsApplied`). The differences are read from
 * `differencesMemo` (`DifferencesMemo.differencesOf`).
 */
const comparisonOf = (
  differencesMemo: DifferencesMemo.Type,
  contributionsAhead: Contributions.Type,
  entry: PlanEntry.Type,
  existing: FhirResourceWithId
): Comparison => {
  const incoming = PlanEntry.reviewedResourceOf(entry)
  const existingWithContributionsApplied = Contributions.withContributionsApplied(
    contributionsAhead,
    existing
  )
  return {
    incoming,
    existingWithContributionsApplied,
    differences: DifferencesMemo.differencesOf(
      differencesMemo,
      incoming,
      existingWithContributionsApplied
    ),
  }
}

/**
 * An existing record an entry of the plan could merge into
 * (`PlanEntry.existingRecordsOf`). It holds the server resource, how the
 * plan knows of it, and the comparison of the entry with it.
 */
interface PossibleMerge {
  readonly existing: FhirResourceWithId
  readonly knownBy: ExistingRecord.KnownBy
  readonly comparison: Comparison
}

/** The possible merges of each entry of a plan that has an existing record, by its record's key. */
type PossibleMerges = HashMap.HashMap<RecordKey.Type, readonly PossibleMerge[]>

/**
 * The possible merges of every entry of `plan` that has an existing record
 * it could merge into (`PlanEntry.existingRecordsOf`). There is one for
 * each such existing record, in that order. Each comparison has the
 * contributions ahead of the entry's record applied
 * (`contributionsAheadOfEach`), as {@link comparisonIn} gives it. An entry
 * with no existing record is absent.
 */
const possibleMergesOf = (plan: ImportPlan.Type): PossibleMerges =>
  HashMap.fromIterable(
    Arr.filterMap(contributionsAheadOfEach(plan.entries), ({ entry, contributionsAhead }) => {
      const possibleMerges = PlanEntry.existingRecordsOf(entry).map(
        ({ resource, knownBy }): PossibleMerge => ({
          existing: resource,
          knownBy,
          comparison: comparisonOf(plan.differencesMemo, contributionsAhead, entry, resource),
        })
      )
      return Arr.isNonEmptyReadonlyArray(possibleMerges)
        ? Option.some([entry.record.key, possibleMerges] as const)
        : Option.none()
    })
  )

/** The possible merges of the record under `key`; none when it has no existing record. */
const possibleMergesOfRecord = (
  possibleMerges: PossibleMerges,
  key: RecordKey.Type
): readonly PossibleMerge[] =>
  HashMap.get(possibleMerges, key).pipe(Option.getOrElse((): readonly PossibleMerge[] => []))

/** The possible merge of the record under `key` into `existing`; `None` when it has none. */
const possibleMergeInto = (
  possibleMerges: PossibleMerges,
  key: RecordKey.Type,
  existing: FhirResourceWithId
): Option.Option<PossibleMerge> =>
  Arr.findFirst(possibleMergesOfRecord(possibleMerges, key), (possibleMerge) =>
    sameStoredResource(possibleMerge.existing, existing)
  )

/**
 * The comparison of the entry of `plan` for the record under `key` with
 * `existing`, a record it could merge into, with the contributions ahead of
 * it applied.
 *
 * @param plan - The plan, the reviewer's choices made
 * @param key - The key of the incoming record
 * @param existing - The record it would merge into: any server record,
 *   such as one the reviewer picked that is not among its existing records
 *   ({@link possibleMergesOf} gives those)
 * @returns The comparison; `None` when `plan` holds no entry for a record
 *   under `key`
 *
 * @remarks
 * Each record ahead of it in merge order (`IncomingRecord.mergeOrder`, then
 * plan order) contributes to `existing` by its entry's effective choice: the
 * reviewer's, else the suggestion's. It brings its entry's reviewed resource
 * (`contributionsAheadOfEach`). The record itself and the records after it
 * never contribute. References compare by what they name, by the
 * differences memo the plan holds, as `suggestPlan` compares them.
 */
const comparisonIn = (
  plan: ImportPlan.Type,
  key: RecordKey.Type,
  existing: FhirResourceWithId
): Option.Option<Comparison> =>
  Option.map(
    Arr.findFirst(contributionsAheadOfEach(plan.entries), ({ entry }) =>
      Equal.equals(entry.record.key, key)
    ),
    ({ entry, contributionsAhead }) =>
      comparisonOf(plan.differencesMemo, contributionsAhead, entry, existing)
  )

export { comparisonIn, comparisonOf, possibleMergeInto, possibleMergesOf, possibleMergesOfRecord }
export type { Comparison, PossibleMerge, PossibleMerges }
