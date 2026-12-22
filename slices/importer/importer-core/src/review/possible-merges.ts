/**
 * Possible merges: the records an entry of the plan could merge into, on
 * the server or saved as new by this import, and what merging into each would change, with what has accumulated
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
import { Array as Arr, Data, HashMap, HashSet, Option, pipe } from 'effect'

import {
  Contribution,
  ContributionsMemo,
  type Difference,
  DifferencesMemo,
  ExistingRecord,
  ImportPlan,
  PlanEntry,
  RecordChoice,
  RecordReviewed,
  type RecordKey,
  RecordKeyed,
  IncomingResource,
  MergeSequence,
} from '../domain/index.ts'
import { MergeSequencesByRecordMergedInto, accumulatedIntoRecordsOfEach } from '../merging/index.ts'
import * as IncomingMerges from './incoming-merges.ts'

/**
 * How the plan knows of a record an entry could merge into: as it knows of
 * an existing record, or because this import saves it as new.
 *
 * - `SavedAsNewByThisImport`: the record is `savedAsNew`'s. `alsoMergedInto`
 *   are the entries of the other incoming records merged into it, in plan
 *   order, so a page can say everything it comes from.
 */
type KnownBy =
  | ExistingRecord.KnownBy
  | {
      readonly _tag: 'SavedAsNewByThisImport'
      readonly savedAsNew: PlanEntry.Type
      readonly alsoMergedInto: readonly PlanEntry.Type[]
    }

/**
 * A record an entry of the plan could merge into, how the plan
 * knows of it, and what merging the resource the entry would bring to it
 * (`PlanEntry.reviewedResourceIfChosen`) would change.
 *
 * @remarks
 * `intoWithContributionsApplied` is the resource the differences were
 * found against, not the form its references were compared in. So a
 * caller reads field values off it and the incoming resource by a
 * difference's field. It reads the identifiers the merge would add as
 * `IdentifierUnion.missingFrom` of its identifiers and the incoming
 * resource.
 *
 * Two possible merges are equal (`Equal.equals`) when they are into the same
 * record, known the same way, with the same record with what has
 * accumulated into it applied and the same differences, each of those
 * resources and the differences the same object. A list of them
 * ({@link PossibleMerges}) is equal to another of equal possible merges in
 * the same order. So after a choice, the possible merges of a record the
 * choice changes nothing for are equal to those before it. That holds for a
 * record that merges into one other records ahead of it
 * contribute to as well: their merge sequence is applied through the plan's
 * contributions memo (`ContributionsMemo`), which gives back the same
 * record while their entries are the same objects.
 */
interface PossibleMerge {
  /** The record merged into: the existing record as the server holds it, or the new record as reviewed, under its id if saved as new. */
  readonly into: FhirResourceWithId
  readonly knownBy: KnownBy
  /** `into` with what has accumulated into it when the entry's record's turn comes applied. */
  readonly intoWithContributionsApplied: FhirResourceWithId
  /** The differences of the resource the entry would bring (`PlanEntry.reviewedResourceIfChosen`) from `intoWithContributionsApplied`. */
  readonly differences: readonly Difference.Type[]
  /** The incoming record the entry's choice merges it into, when that record merges into this one instead of being saved as new; `None` otherwise. */
  readonly insteadOf: Option.Option<PlanEntry.Type>
}

/**
 * A record an entry could merge into, before what merging into it would
 * change is found: a {@link PossibleMerge}'s record, how the plan knows of
 * it, and what it stands in for.
 */
type RecordToMergeInto = Pick<PossibleMerge, 'into' | 'knownBy' | 'insteadOf'>

/** `existingRecord` as a record an entry could merge into, standing in for none. */
const existingToMergeInto = ({ resource, knownBy }: ExistingRecord.Type): RecordToMergeInto => ({
  into: resource,
  knownBy,
  insteadOf: Option.none(),
})

/** The merge into `recordToMergeInto`'s record that takes `fieldsTaken`: into the incoming record for one this import saves as new, else into the existing record. */
const mergeTaking = (
  { into, knownBy }: RecordToMergeInto,
  fieldsTaken: HashSet.HashSet<string>
): RecordChoice.Merge =>
  knownBy._tag === 'SavedAsNewByThisImport'
    ? RecordChoice.MergeIntoIncomingRecord({
        into: RecordKeyed.keyOf(knownBy.savedAsNew),
        fieldsTaken,
      })
    : RecordChoice.MergeIntoExistingRecord({ existing: into, fieldsTaken })

/** The merge into `recordToMergeInto`'s record that takes no field. */
const mergeTakingNoField = (recordToMergeInto: RecordToMergeInto): RecordChoice.Merge =>
  mergeTaking(recordToMergeInto, HashSet.empty())

/** The merge into `possibleMerge`'s record that takes the fields that fill a gap in it. */
const mergeFillingGaps = (possibleMerge: PossibleMerge): RecordChoice.Merge =>
  mergeTaking(possibleMerge, RecordChoice.fieldsFillingGapsOf(possibleMerge.differences))

/** The merge into `possibleMerge`'s record that takes every field that differs. */
const mergeTakingEveryField = (possibleMerge: PossibleMerge): RecordChoice.Merge =>
  mergeTaking(possibleMerge, RecordChoice.fieldsOf(possibleMerge.differences))

/** Whether `choice` merges into `recordToMergeInto`'s record, whatever fields it takes. */
const isMergeInto = (choice: RecordChoice.Type, recordToMergeInto: RecordToMergeInto): boolean =>
  RecordChoice.isMerge(choice) &&
  RecordChoice.mergesIntoSameRecord(choice, mergeTakingNoField(recordToMergeInto))

/**
 * The record of `savedAsNew`, an entry of `plan` saved as new, as one
 * `entry`'s could merge into, standing in for none.
 */
const newRecordToMergeInto = (
  plan: ImportPlan.Type,
  incomingMerges: IncomingMerges.Type,
  entry: PlanEntry.Type,
  savedAsNew: PlanEntry.Type
): RecordToMergeInto => ({
  into: ContributionsMemo.newRecordOf(plan.contributionsMemo, savedAsNew),
  knownBy: Data.struct({
    _tag: 'SavedAsNewByThisImport' as const,
    savedAsNew,
    alsoMergedInto: Data.array(
      IncomingMerges.entriesMergingInto(incomingMerges, RecordKeyed.keyOf(savedAsNew)).filter(
        (merging) => !RecordKeyed.sameKey(merging, RecordKeyed.keyOf(entry))
      )
    ),
  }),
  insteadOf: Option.none(),
})

/**
 * Every incoming record of `plan` that `entry`'s could merge into
 * (`IncomingMerges.entriesToMergeInto`): the ones a reviewer picks from.
 */
const newRecordsToMergeInto = (
  plan: ImportPlan.Type,
  entry: PlanEntry.Type
): readonly RecordToMergeInto[] => {
  const incomingMerges = IncomingMerges.of(plan)
  return IncomingMerges.entriesToMergeInto(plan, entry).map((savedAsNew) =>
    newRecordToMergeInto(plan, incomingMerges, entry, savedAsNew)
  )
}

/**
 * Where `chosenInto`, the entry of the incoming record `entry`'s choice
 * merges it into, sends that record: into itself while it is saved as new,
 * else into the record it merges into, a server record or another new one,
 * standing in for it. `None` when it is not added or not decided.
 *
 * @param existing - The existing records `entry`'s record could merge into,
 *   which say how the plan knows of a server record
 */
const whereChosenIntoGoes = (
  plan: ImportPlan.Type,
  incomingMerges: IncomingMerges.Type,
  existing: readonly RecordToMergeInto[],
  entry: PlanEntry.Type,
  chosenInto: PlanEntry.Type
): Option.Option<RecordToMergeInto> => {
  if (RecordReviewed.isSavedAsNew(chosenInto)) {
    return Option.some(newRecordToMergeInto(plan, incomingMerges, entry, chosenInto))
  }
  const newRecord = Option.map(ImportPlan.entryMergedIntoOf(plan, chosenInto), (savedAsNew) =>
    newRecordToMergeInto(plan, incomingMerges, entry, savedAsNew)
  )
  const standingIn = Option.orElse(newRecord, () =>
    Option.map(ImportPlan.recordMergedIntoOf(plan, chosenInto), (serverRecord) =>
      pipe(
        Arr.findFirst(existing, ({ into }) => sameStoredResource(into, serverRecord)),
        Option.getOrElse(() =>
          existingToMergeInto({
            resource: serverRecord,
            knownBy: ExistingRecord.ChosenByReviewer(),
          })
        )
      )
    )
  )
  return Option.map(standingIn, (record) => ({ ...record, insteadOf: Option.some(chosenInto) }))
}

/**
 * Every record `entry`'s could merge into, each once: the existing ones
 * (`PlanEntry.existingRecordsOf`), and, for a choice that merges it into an
 * incoming record, that one, last. When that one now merges into another
 * record, the other is offered first in its place.
 */
const recordsToMergeInto = (
  plan: ImportPlan.Type,
  incomingMerges: IncomingMerges.Type,
  entry: PlanEntry.Type
): readonly RecordToMergeInto[] => {
  const existing = PlanEntry.existingRecordsOf(entry).map(existingToMergeInto)
  const chosenInto = Option.flatMap(
    RecordReviewed.effectiveChoiceOf(entry),
    RecordChoice.incomingKeyIfMerge
  )
  if (Option.isNone(chosenInto)) return existing
  return pipe(
    ImportPlan.get(plan, chosenInto.value),
    Option.flatMap((chosenEntry) =>
      whereChosenIntoGoes(plan, incomingMerges, existing, entry, chosenEntry)
    ),
    Option.map((record) =>
      Option.isSome(record.insteadOf)
        ? [record, ...existing.filter(({ into }) => !sameStoredResource(into, record.into))]
        : [...existing, record]
    ),
    Option.getOrElse(() => existing)
  )
}

/**
 * The possible merge of `entry` into the record of `recordToMergeInto`.
 * `accumulatedIntoRecords` is what has accumulated into records when
 * `entry`'s record's turn comes. The merge sequence it holds for that
 * record is applied to it first, through `contributionsMemo`
 * (`MergeSequencesByRecordMergedInto.applyTo`). The differences are read from
 * `differencesMemo` (`DifferencesMemo.differencesOf`), of the resource
 * `entry` would bring to the merge (`PlanEntry.reviewedResourceIfChosen`): its
 * edit only when the merge keeps it, so a choice offered from them takes
 * the right fields whether or not it removes the edit.
 */
const possibleMergeOf = (
  differencesMemo: DifferencesMemo.Type,
  contributionsMemo: ContributionsMemo.Type,
  accumulatedIntoRecords: MergeSequencesByRecordMergedInto.Type,
  entry: PlanEntry.Type,
  recordToMergeInto: RecordToMergeInto
): PossibleMerge => {
  const { into, knownBy, insteadOf } = recordToMergeInto
  const intoWithContributionsApplied = MergeSequencesByRecordMergedInto.applyTo(
    contributionsMemo,
    accumulatedIntoRecords,
    into
  )
  return Data.struct({
    into,
    knownBy,
    insteadOf,
    intoWithContributionsApplied,
    differences: DifferencesMemo.differencesOf(
      differencesMemo,
      PlanEntry.reviewedResourceIfChosen(entry, mergeTakingNoField(recordToMergeInto)),
      intoWithContributionsApplied
    ),
  })
}

/**
 * The possible merges of each entry of a plan that has a record to merge
 * into, by its record's key, each list equal to another of equal possible
 * merges in the same order (`Data.array`).
 */
type PossibleMerges = HashMap.HashMap<RecordKey.Type, readonly PossibleMerge[]>

/**
 * The possible merges of every entry of `plan` that has a record it could
 * merge into ({@link recordsToMergeInto}). There is one for each such
 * record, in that order. Each has what has accumulated into it when the
 * entry's record's turn comes applied (`accumulatedIntoRecordsOfEach`). An
 * entry with none is absent.
 *
 * @param incomingMerges - The incoming merges of `plan`, for a caller that
 *   has them already
 */
const possibleMergesOf = (
  plan: ImportPlan.Type,
  incomingMerges: IncomingMerges.Type = IncomingMerges.of(plan)
): PossibleMerges =>
  HashMap.fromIterable(
    Arr.filterMap(accumulatedIntoRecordsOfEach(plan), ({ entry, accumulatedIntoRecords }) => {
      const possibleMerges = recordsToMergeInto(plan, incomingMerges, entry).map((record) =>
        possibleMergeOf(
          plan.differencesMemo,
          plan.contributionsMemo,
          accumulatedIntoRecords,
          entry,
          record
        )
      )
      return Arr.isNonEmptyReadonlyArray(possibleMerges)
        ? Option.some([RecordKeyed.keyOf(entry), Data.array(possibleMerges)] as const)
        : Option.none()
    })
  )

/** The possible merges of a record with none: one list, so every such record's are the same value. */
const NO_POSSIBLE_MERGES: readonly PossibleMerge[] = []

/**
 * The possible merges of the record under `key`; none when it has no
 * record to merge into.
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
 * The possible merge of the entry of `plan` for the record under `key` into
 * the record `toMergeInto` gives for that entry, made on its own; `None`
 * when `plan` holds no entry for it, or `toMergeInto` gives none.
 */
const possibleMergeOnItsOwn = (
  plan: ImportPlan.Type,
  key: RecordKey.Type,
  toMergeInto: (entry: PlanEntry.Type) => Option.Option<RecordToMergeInto>
): Option.Option<PossibleMerge> =>
  pipe(
    Arr.findFirst(accumulatedIntoRecordsOfEach(plan), ({ entry }) =>
      RecordKeyed.sameKey(entry, key)
    ),
    Option.flatMap(({ entry, accumulatedIntoRecords }) =>
      Option.map(toMergeInto(entry), (record) =>
        possibleMergeOf(
          plan.differencesMemo,
          plan.contributionsMemo,
          accumulatedIntoRecords,
          entry,
          record
        )
      )
    )
  )

/**
 * The possible merge of the entry of `plan` for the record under `key` into
 * `picked`, a server record the reviewer picks, made on its own. `picked`
 * need not be one the plan lists for the record.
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
 * applied (`accumulatedIntoRecordsOfEach`): each record before it in merge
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
  possibleMergeOnItsOwn(plan, key, () =>
    Option.some(
      existingToMergeInto({ resource: picked, knownBy: ExistingRecord.ChosenByReviewer() })
    )
  )

/**
 * The possible merge of the entry of `plan` for the record under `key` into
 * the incoming record under `into`, which the reviewer picks, made on its
 * own as {@link possibleMergeIntoPicked} makes one. `None` when that is not
 * one the record could merge into ({@link newRecordsToMergeInto}).
 */
const possibleMergeIntoPickedIncoming = (
  plan: ImportPlan.Type,
  key: RecordKey.Type,
  into: RecordKey.Type
): Option.Option<PossibleMerge> =>
  possibleMergeOnItsOwn(plan, key, (entry) =>
    Option.map(
      Arr.findFirst(IncomingMerges.entriesToMergeInto(plan, entry), (savedAsNew) =>
        RecordKeyed.sameKey(savedAsNew, into)
      ),
      (savedAsNew) => newRecordToMergeInto(plan, IncomingMerges.of(plan), entry, savedAsNew)
    )
  )

/**
 * What `merge`, `record`'s choice, writes before any edit: the record of
 * `possibleMerge` with what has accumulated into it applied
 * (`intoWithContributionsApplied`), then the fields `merge` takes from
 * the record's resource laid over it and the record's identifiers added
 * (`MergeSequence.intoWithContributionsApplied`), under its own id.
 */
const mergedResourceOf = (
  { intoWithContributionsApplied }: PossibleMerge,
  record: IncomingResource.Type,
  merge: RecordChoice.Merge
): FhirResourceWithId =>
  MergeSequence.intoWithContributionsApplied(
    Arr.of(
      Contribution.TakenFields({
        into: intoWithContributionsApplied,
        incomingResource: IncomingResource.resourceOf(record),
        fieldsTaken: merge.fieldsTaken,
      })
    )
  )

/**
 * The possible merge `merge`, the choice of the record under `key`, goes
 * into; `None` for a merge into an incoming record no longer in force.
 *
 * @throws When the record has no possible merge into the existing record
 *   `merge` names. Every existing record a choice names is among its entry's
 *   (`PlanEntry.existingRecordsOf`), so that is a defect.
 */
const possibleMergeChosen = (
  possibleMerges: PossibleMerges,
  key: RecordKey.Type,
  merge: RecordChoice.Merge
): Option.Option<PossibleMerge> => {
  const chosen = Arr.findFirst(possibleMergesOfRecord(possibleMerges, key), (possibleMerge) =>
    isMergeInto(merge, possibleMerge)
  )
  if (Option.isNone(chosen) && RecordChoice.is('MergeIntoExistingRecord')(merge)) {
    throw new Error('A merge into an existing record the record has no possible merge into')
  }
  return chosen
}

/**
 * The resource an edit of `record` starts from: its edit, when it has one;
 * else, when its choice in force merges into another record, what the
 * merge writes ({@link mergedResourceOf}), under that record's id;
 * else the record's own resource, which has no id until it is written.
 *
 * @remarks
 * An edit replaces the content of what its record writes whole
 * (`MergeSequence`), so an edit of a merge starts from the merge's result,
 * and keeps every field only the record merged into holds. Records after it
 * in merge order still lay their taken fields over the edit. A choice the
 * edit does not stand under removes it (`PlanEntry.keepsEdit`), and so
 * does a change to the incoming record it merges into, or to what a record
 * ahead of it contributes (`ImportPlan.choose`, `setEdit`).
 */
const resourceEditStartsFrom = (
  possibleMerges: PossibleMerges,
  record: RecordKeyed.Type & RecordReviewed.Type
): FhirResource =>
  Option.getOrElse(RecordReviewed.editIfAny(record), () =>
    RecordReviewed.effectiveChoiceIfMerge(record).pipe(
      Option.flatMap((merge) =>
        Option.map(
          possibleMergeChosen(possibleMerges, RecordKeyed.keyOf(record), merge),
          (possibleMerge) => mergedResourceOf(possibleMerge, record, merge)
        )
      ),
      Option.getOrElse(() => IncomingResource.resourceOf(record))
    )
  )

export {
  existingToMergeInto,
  isMergeInto,
  mergeFillingGaps,
  mergeTaking,
  mergeTakingEveryField,
  mergeTakingNoField,
  newRecordsToMergeInto,
  possibleMergeIntoPicked,
  possibleMergeIntoPickedIncoming,
  possibleMergeOf,
  possibleMergesOf,
  possibleMergesOfRecord,
  resourceEditStartsFrom,
}
export type { PossibleMerge, PossibleMerges, RecordToMergeInto }
