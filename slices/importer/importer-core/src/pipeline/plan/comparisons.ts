/**
 * Comparisons: what merging a record of an import plan into an existing
 * record would change, with the contributions ahead of it applied. The plan's
 * possible merges hold one for every record and each existing record it
 * could merge into. {@link comparisonIn} gives one for one record and any
 * existing record.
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
import * as PlannedRecord from './planned-record.ts'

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
  /** The incoming record's resource as reviewed (`PlannedRecord.reviewedResourceOf`). */
  readonly incoming: FhirResource
  /** The existing record with the contributions ahead of the incoming record in merge order applied. */
  readonly existingWithContributionsApplied: FhirResourceWithId
  readonly differences: readonly Difference.Type[]
}

/**
 * `planned`'s resource as reviewed, compared with `existing`.
 * `contributionsAhead` are the contributions ahead of `planned` in merge
 * order, and they are applied to `existing` first
 * (`Contributions.withContributionsApplied`). The differences are read from
 * `differencesMemo` (`DifferencesMemo.differencesOf`).
 */
const comparisonOf = (
  differencesMemo: DifferencesMemo.Type,
  contributionsAhead: Contributions.Type,
  planned: PlannedRecord.Type,
  existing: FhirResourceWithId
): Comparison => {
  const incoming = PlannedRecord.reviewedResourceOf(planned)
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
 * An existing record a record of the plan could merge into
 * (`PlannedRecord.existingRecordsOf`). It holds the server resource, how the
 * plan knows of it, and the comparison of the record with it.
 */
interface PossibleMerge {
  readonly existing: FhirResourceWithId
  readonly knownBy: ExistingRecord.KnownBy
  readonly comparison: Comparison
}

/** The possible merges of each record of a plan that has an existing record, by its key. */
type PossibleMerges = HashMap.HashMap<RecordKey.Type, readonly PossibleMerge[]>

/**
 * The possible merges of every record of `plan` that has an existing record
 * it could merge into (`PlannedRecord.existingRecordsOf`). There is one for
 * each such existing record, in that order. Each comparison has the
 * contributions ahead of the record applied (`contributionsAheadOfEach`), as
 * {@link comparisonIn} gives it. A record with no existing record has no
 * entry.
 */
const possibleMergesOf = (plan: ImportPlan.Type): PossibleMerges =>
  HashMap.fromIterable(
    Arr.filterMap(contributionsAheadOfEach(plan.records), ({ planned, contributionsAhead }) => {
      const possibleMerges = PlannedRecord.existingRecordsOf(planned).map(
        ({ resource, knownBy }): PossibleMerge => ({
          existing: resource,
          knownBy,
          comparison: comparisonOf(plan.differencesMemo, contributionsAhead, planned, resource),
        })
      )
      return Arr.isNonEmptyReadonlyArray(possibleMerges)
        ? Option.some([planned.record.key, possibleMerges] as const)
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
 * The comparison of the record of `plan` under `key` with `existing`, a
 * record it could merge into, with the contributions ahead of it applied.
 *
 * @param plan - The plan, the reviewer's choices made
 * @param key - The key of the incoming record
 * @param existing - The record it would merge into: any server record,
 *   such as one the reviewer picked that is not among its existing records
 *   ({@link possibleMergesOf} gives those)
 * @returns The comparison; `None` when `plan` holds no record under `key`
 *
 * @remarks
 * Each record ahead of it in merge order (`IncomingRecord.mergeOrder`, then
 * plan order) contributes to `existing` by its effective choice: the
 * reviewer's, else the suggestion's. It brings its reviewed resource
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
    Arr.findFirst(contributionsAheadOfEach(plan.records), ({ planned }) =>
      Equal.equals(planned.record.key, key)
    ),
    ({ planned, contributionsAhead }) =>
      comparisonOf(plan.differencesMemo, contributionsAhead, planned, existing)
  )

export { comparisonIn, comparisonOf, possibleMergeInto, possibleMergesOf, possibleMergesOfRecord }
export type { Comparison, PossibleMerge, PossibleMerges }
