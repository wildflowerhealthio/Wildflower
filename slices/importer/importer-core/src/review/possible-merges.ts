/**
 * Possible merges: the existing records an entry of the plan could merge
 * into, and what merging into each would change, with what has accumulated
 * into it when the entry's record's turn comes applied
 * (`EntryWithAccumulatedMergeSequences`). The incoming side is the entry's
 * resource as reviewed: the reviewer's edit, else the record's resource.
 *
 * @packageDocumentation
 */
import {
  type FhirResource,
  type FhirResourceWithId,
  sameStoredResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, HashMap, Option } from 'effect'

import {
  Contribution,
  type ContributionsMemo,
  type Difference,
  DifferencesMemo,
  ExistingRecord,
  type ImportPlan,
  PlanEntry,
  RecordChoice,
  RecordReviewed,
  type RecordKey,
  RecordKeyed,
  IncomingResource,
  MergeSequence,
} from '../domain/index.ts'
import { MergeSequencesByExistingRecord, accumulatedIntoExistingOfEach } from '../merging/index.ts'
import * as CombinedRecords from './combined-records.ts'

/**
 * An existing record an entry of the plan could merge into, how the plan
 * knows of it, and what merging the resource the entry would bring to it
 * (`PlanEntry.reviewedResourceIfChosen`) would change.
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
 * existing record, known the same way, with the same record with what has
 * accumulated into it applied and the same differences, each of those
 * resources and the differences the same object. A list of them
 * ({@link PossibleMerges}) is equal to another of equal possible merges in
 * the same order. So after a choice, the possible merges of a record the
 * choice changes nothing for are equal to those before it. That holds for a
 * record that merges into an existing record other records ahead of it
 * contribute to as well: their merge sequence is applied through the plan's
 * contributions memo (`ContributionsMemo`), which gives back the same
 * record while their entries are the same objects.
 */
interface PossibleMerge {
  /** The existing record as the server holds it: what a choice names. */
  readonly existing: FhirResourceWithId
  readonly knownBy: ExistingRecord.KnownBy
  /** `existing` with what has accumulated into it when the entry's record's turn comes applied. */
  readonly existingWithContributionsApplied: FhirResourceWithId
  /** The differences of the resource the entry would bring (`PlanEntry.reviewedResourceIfChosen`) from `existingWithContributionsApplied`. */
  readonly differences: readonly Difference.Type[]
}

/**
 * The possible merge of `entry` into `existingRecord`.
 * `accumulatedIntoExisting` is what has accumulated into existing when
 * `entry`'s record's turn comes. The merge sequence it holds for the
 * existing record is applied to it first, through `contributionsMemo`
 * (`MergeSequencesByExistingRecord.applyTo`). The differences are read from
 * `differencesMemo` (`DifferencesMemo.differencesOf`), of the resource
 * `entry` would bring to the merge (`PlanEntry.reviewedResourceIfChosen`): its
 * edit only when the merge keeps it, so a choice offered from them takes
 * the right fields whether or not it removes the edit. From a record the
 * matcher has evidence is another patient's the patient is always one of
 * them, but for an edit, which names whom the reviewer had it name: the
 * memo's rule (`DifferencesMemo.differencesOf`).
 */
const possibleMergeOf = (
  differencesMemo: DifferencesMemo.Type,
  contributionsMemo: ContributionsMemo.Type,
  accumulatedIntoExisting: MergeSequencesByExistingRecord.Type,
  entry: PlanEntry.Type,
  { resource: existing, knownBy }: ExistingRecord.Type
): PossibleMerge => {
  const existingWithContributionsApplied = MergeSequencesByExistingRecord.applyTo(
    contributionsMemo,
    accumulatedIntoExisting,
    existing
  )
  const incomingResource = PlanEntry.reviewedResourceIfChosen(
    entry,
    RecordChoice.mergeTakingNoField(existing)
  )
  return Data.struct({
    existing,
    knownBy,
    existingWithContributionsApplied,
    differences: DifferencesMemo.differencesOf(
      differencesMemo,
      incomingResource,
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
 * it could merge into (`PlanEntry.existingRecordsToMergeInto`). There is one for
 * each such existing record, in that order. Each has what has accumulated
 * into it when the entry's record's turn comes applied
 * (`accumulatedIntoExistingOfEach`). A terminal record has those of the
 * records combined into it too, after its own: they are one entity, so what
 * the server may hold of any of them is what it may hold of it, and it is
 * the one asked. An entry with no existing record is absent.
 */
const possibleMergesOf = (plan: ImportPlan.Type): PossibleMerges => {
  const combinedRecords = CombinedRecords.groupedByTerminalEntry(plan)
  const existingRecordsOfEntity = (entry: PlanEntry.Type): readonly ExistingRecord.Type[] =>
    Arr.dedupeWith(
      [
        entry,
        ...CombinedRecords.otherConstituentsOf(combinedRecords, RecordKeyed.keyOf(entry)),
      ].flatMap(PlanEntry.existingRecordsToMergeInto),
      (left, right) => sameStoredResource(left.resource, right.resource)
    )
  return HashMap.fromIterable(
    Arr.filterMap(
      accumulatedIntoExistingOfEach(plan.contributionsMemo, plan.entries),
      ({ entry, accumulatedIntoExisting }) => {
        const possibleMerges = existingRecordsOfEntity(entry).map((existingRecord) =>
          possibleMergeOf(
            plan.differencesMemo,
            plan.contributionsMemo,
            accumulatedIntoExisting,
            entry,
            existingRecord
          )
        )
        return Arr.isNonEmptyReadonlyArray(possibleMerges)
          ? Option.some([RecordKeyed.keyOf(entry), Data.array(possibleMerges)] as const)
          : Option.none()
      }
    )
  )
}

/** The possible merges of a record with no existing record: one list, so every such record's are the same value. */
const NO_POSSIBLE_MERGES: readonly PossibleMerge[] = []

/**
 * The possible merges of the record under `key`; none when it has no
 * existing record.
 *
 * @remarks
 * A record with none gets the same empty list on every call, so a memoised
 * component handed it sees an unchanged prop.
 */
const possibleMergesOfRecord = (
  possibleMerges: PossibleMerges,
  key: RecordKey.Type
): readonly PossibleMerge[] =>
  HashMap.get(possibleMerges, key).pipe(Option.getOrElse(() => NO_POSSIBLE_MERGES))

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
 * `picked` has what has accumulated into it when the record's turn comes
 * applied (`accumulatedIntoExistingOfEach`): each record before it in merge
 * order (`IncomingRecord.mergeOrder`) contributes to `picked` by its
 * entry's effective choice, the reviewer's, else the suggestion's, bringing
 * its entry's reviewed resource. The record itself and the records after
 * it never contribute. References compare by what they name, by the
 * differences memo the plan holds, as `suggestPlan` compares them.
 */
const possibleMergeIntoPicked = (
  plan: ImportPlan.Type,
  key: RecordKey.Type,
  picked: FhirResourceWithId
): Option.Option<PossibleMerge> =>
  Option.map(
    Arr.findFirst(
      accumulatedIntoExistingOfEach(plan.contributionsMemo, plan.entries),
      ({ entry }) => RecordKeyed.sameKey(entry, key)
    ),
    ({ entry, accumulatedIntoExisting }) =>
      possibleMergeOf(
        plan.differencesMemo,
        plan.contributionsMemo,
        accumulatedIntoExisting,
        entry,
        {
          resource: picked,
          knownBy: ExistingRecord.ChosenByReviewer(),
        }
      )
  )

/**
 * What `merge`, `record`'s choice, writes before any edit: the existing
 * record with what has accumulated into it applied (its possible merge's
 * `existingWithContributionsApplied`), then the fields `merge` takes from
 * the record's resource laid over it and the record's identifiers added
 * (`MergeSequence.existingWithContributionsApplied`), under the existing
 * record's id.
 *
 * @throws When `record` has no possible merge into `merge`'s existing
 *   record. Every existing record a choice names is among its entry's
 *   (`PlanEntry.existingRecordsToMergeInto`), so that is a defect.
 */
const mergedResourceOf = (
  possibleMerges: PossibleMerges,
  record: RecordKeyed.Type & IncomingResource.Type,
  merge: Contribution.MergeChoice
): FhirResourceWithId => {
  const { existingWithContributionsApplied } = Option.getOrThrowWith(
    possibleMergeInto(possibleMerges, RecordKeyed.keyOf(record), merge.existing),
    () => new Error('A merge into an existing record the record has no possible merge into')
  )
  return MergeSequence.existingWithContributionsApplied(
    Arr.of(
      Contribution.TakenFields({
        existing: existingWithContributionsApplied,
        incomingResource: IncomingResource.resourceOf(record),
        fieldsTaken: merge.fieldsTaken,
      })
    )
  )
}

/**
 * The resource an edit of `record` starts from: its edit, when it has one;
 * else, when its effective choice merges into an existing record, what the
 * merge writes ({@link mergedResourceOf}), under the existing record's id;
 * else the record's own resource, which has no id until it is written.
 *
 * @remarks
 * An edit replaces the content of what its record writes whole
 * (`MergeSequence`), so an edit of a merge starts from the merge's result,
 * and keeps every field only the existing record holds. Records after it
 * in merge order still lay their taken fields over the edit. A choice the
 * edit does not stand under removes it (`PlanEntry.keepsEdit`), and so
 * does a change to what a record ahead of it contributes to the existing
 * record (`ImportPlan.choose`).
 */
const resourceEditStartsFrom = (
  possibleMerges: PossibleMerges,
  record: RecordKeyed.Type & RecordReviewed.Type
): FhirResource =>
  Option.getOrElse(RecordReviewed.editIfAny(record), () =>
    RecordReviewed.effectiveChoiceIfMergeIntoExisting(record).pipe(
      Option.map((merge) => mergedResourceOf(possibleMerges, record, merge)),
      Option.getOrElse(() => IncomingResource.resourceOf(record))
    )
  )

export {
  possibleMergeInto,
  possibleMergeIntoPicked,
  possibleMergeOf,
  possibleMergesOf,
  possibleMergesOfRecord,
  resourceEditStartsFrom,
}
export type { PossibleMerge, PossibleMerges }
