/**
 * Possible merges: the existing records an entry of the plan could merge
 * into, and what merging into each would change, with the contributions
 * ahead of the entry's record applied. The incoming side is the entry's
 * resource as reviewed: the reviewer's edit, else the record's resource.
 *
 * @packageDocumentation
 */
import { type FhirResourceWithId, sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, Equal, HashMap, Option } from 'effect'

import {
  type Difference,
  DifferencesMemo,
  ExistingRecord,
  type ImportPlan,
  PlanEntry,
  type RecordKey,
} from '../domain/index.ts'
import { Contributions, contributionsAheadOfEach } from '../merging/index.ts'

/**
 * An existing record an entry of the plan could merge into, how the plan
 * knows of it, and what merging the entry's resource as reviewed into it
 * would change.
 *
 * @remarks
 * `existingWithContributionsApplied` is the resource the differences were
 * found against, not the form its references were compared in. So a
 * caller reads field values off it and the incoming resource by a
 * difference's field. It reads the identifiers the merge would add as
 * `IdentifierUnion.missingFrom` of its identifiers and the incoming
 * resource.
 *
 * Two possible merges are equal (`Equal.equals`) when they are of the same
 * existing record, known the same way, with the same record with the
 * contributions ahead applied and the same differences, each of those
 * resources and the differences the same object. A list of them
 * ({@link PossibleMerges}) is equal to another of equal possible merges in
 * the same order. So after a choice, the possible merges of a record the
 * choice changes nothing for are equal to those before it. A record that
 * merges into an existing record other records ahead of it contribute to
 * has the contributions applied again on each review, as a new resource, so
 * its possible merges are never equal to the ones before: never stale, only
 * new.
 */
interface PossibleMerge {
  /** The existing record as the server holds it: what a choice names. */
  readonly existing: FhirResourceWithId
  readonly knownBy: ExistingRecord.KnownBy
  /** `existing` with the contributions ahead of the entry's record in merge order applied. */
  readonly existingWithContributionsApplied: FhirResourceWithId
  /** The differences of the entry's resource as reviewed from `existingWithContributionsApplied`. */
  readonly differences: readonly Difference.Type[]
}

/**
 * The possible merge of `entry` into `existingRecord`.
 * `contributionsAhead` are the contributions ahead of `entry`'s record in
 * merge order. They are applied to the existing record first
 * (`Contributions.withContributionsApplied`). The differences are read from
 * `differencesMemo` (`DifferencesMemo.differencesOf`).
 */
const possibleMergeOf = (
  differencesMemo: DifferencesMemo.Type,
  contributionsAhead: Contributions.Type,
  entry: PlanEntry.Type,
  { resource: existing, knownBy }: ExistingRecord.Type
): PossibleMerge => {
  const existingWithContributionsApplied = Contributions.withContributionsApplied(
    contributionsAhead,
    existing
  )
  return Data.struct({
    existing,
    knownBy,
    existingWithContributionsApplied,
    differences: DifferencesMemo.differencesOf(
      differencesMemo,
      PlanEntry.reviewedResourceOf(entry),
      existingWithContributionsApplied
    ),
  })
}

/**
 * The possible merges of each entry of a plan that has an existing record,
 * by its record's key, each list equal to another of equal possible merges
 * in the same order (`Data.array`).
 */
type PossibleMerges = HashMap.HashMap<RecordKey.Type, readonly PossibleMerge[]>

/**
 * The possible merges of every entry of `plan` that has an existing record
 * it could merge into (`PlanEntry.existingRecordsOf`). There is one for
 * each such existing record, in that order. Each has the contributions
 * ahead of the entry's record applied (`contributionsAheadOfEach`). An
 * entry with no existing record is absent.
 */
const possibleMergesOf = (plan: ImportPlan.Type): PossibleMerges =>
  HashMap.fromIterable(
    Arr.filterMap(contributionsAheadOfEach(plan.entries), ({ entry, contributionsAhead }) => {
      const possibleMerges = PlanEntry.existingRecordsOf(entry).map((existingRecord) =>
        possibleMergeOf(plan.differencesMemo, contributionsAhead, entry, existingRecord)
      )
      return Arr.isNonEmptyReadonlyArray(possibleMerges)
        ? Option.some([entry.record.key, Data.array(possibleMerges)] as const)
        : Option.none()
    })
  )

/**
 * The possible merges of the record under `key`; an empty `Data` list,
 * equal to any other, when it has no existing record.
 */
const possibleMergesOfRecord = (
  possibleMerges: PossibleMerges,
  key: RecordKey.Type
): readonly PossibleMerge[] =>
  HashMap.get(possibleMerges, key).pipe(
    Option.getOrElse((): readonly PossibleMerge[] => Data.array([]))
  )

/**
 * The possible merge of the record under `key` into `existing`, found among
 * those {@link possibleMergesOf} made; `None` when it has none. Call it for
 * an existing record the plan lists for the record; for a server record the
 * reviewer picks, call {@link possibleMergeIntoPicked}.
 */
const possibleMergeInto = (
  possibleMerges: PossibleMerges,
  key: RecordKey.Type,
  existing: FhirResourceWithId
): Option.Option<PossibleMerge> =>
  Arr.findFirst(possibleMergesOfRecord(possibleMerges, key), (possibleMerge) =>
    sameStoredResource(possibleMerge.existing, existing)
  )

/**
 * The possible merge of the entry of `plan` for the record under `key` into
 * `picked`, a server record the reviewer picks, made on its own. Call it
 * for a record the reviewer picks, which need not be one the plan lists
 * for the record; for one the plan lists, call {@link possibleMergeInto}.
 *
 * @param plan - The plan, the reviewer's choices made
 * @param key - The key of the incoming record
 * @param picked - The server record the reviewer picks
 * @returns The possible merge, known by `ChosenByReviewer`: what `picked`
 *   becomes once the reviewer chooses it. `None` when `plan` holds no entry
 *   for a record under `key`.
 *
 * @remarks
 * Each record ahead of it in merge order (`IncomingRecord.mergeOrder`, then
 * plan order) contributes to `picked` by its entry's effective choice: the
 * reviewer's, else the suggestion's. It brings its entry's reviewed resource
 * (`contributionsAheadOfEach`). The record itself and the records after it
 * never contribute. References compare by what they name, by the
 * differences memo the plan holds, as `suggestPlan` compares them.
 */
const possibleMergeIntoPicked = (
  plan: ImportPlan.Type,
  key: RecordKey.Type,
  picked: FhirResourceWithId
): Option.Option<PossibleMerge> =>
  Option.map(
    Arr.findFirst(contributionsAheadOfEach(plan.entries), ({ entry }) =>
      Equal.equals(entry.record.key, key)
    ),
    ({ entry, contributionsAhead }) =>
      possibleMergeOf(plan.differencesMemo, contributionsAhead, entry, {
        resource: picked,
        knownBy: ExistingRecord.ChosenByReviewer(),
      })
  )

export {
  possibleMergeInto,
  possibleMergeIntoPicked,
  possibleMergeOf,
  possibleMergesOf,
  possibleMergesOfRecord,
}
export type { PossibleMerge, PossibleMerges }
