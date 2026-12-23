/**
 * Possible merges: the records an entry of the plan could merge into, on
 * the server or saved as new by this import, and what merging into each would change, with what has accumulated
 * into it when the entry's record's turn comes applied
 * (`EntryWithAccumulatedMergeSequences`). The incoming side is the entry's
 * resource as reviewed: the reviewer's edit, else the record's resource.
 *
 * @packageDocumentation
 */
import { MatchGrade } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResource,
  type FhirResourceWithId,
  sameStoredResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, HashMap, HashSet, Match, Option, pipe } from 'effect'

import {
  Contribution,
  ContributionsMemo,
  type Difference,
  DifferencesMemo,
  ExistingRecord,
  ImportPlan,
  type IncomingMatch,
  IncomingRecord,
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
 *   order, so a page can say everything it comes from. `grade` is the best
 *   one the entry's record matches any of those at; `None` when it matches
 *   none, and the reviewer picked it.
 */
type KnownBy =
  | ExistingRecord.KnownBy
  | {
      readonly _tag: 'SavedAsNewByThisImport'
      readonly savedAsNew: PlanEntry.Type
      readonly alsoMergedInto: readonly PlanEntry.Type[]
      readonly grade: Option.Option<MatchGrade.Type>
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
  /**
   * The differences of the resource the entry would bring
   * (`PlanEntry.reviewedResourceIfChosen`) from
   * `intoWithContributionsApplied`. None while the incoming record merged into
   * is edited: the merge takes no field then (`Contribution.mergeAsCounted`).
   */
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
    grade: Option.none(),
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
 * Where the record of `other`, another entry of `plan`, goes, as a record
 * `entry`'s could merge into: into itself while it is saved as new, else into
 * the record it merges into, a server record or another new one. `None` when
 * it is not added or not decided, and when it goes into `entry`'s own.
 *
 * @param existing - The existing records `entry`'s record could merge into,
 *   which say how the plan knows of a server record
 */
const whereOtherGoes = (
  plan: ImportPlan.Type,
  incomingMerges: IncomingMerges.Type,
  existing: readonly RecordToMergeInto[],
  entry: PlanEntry.Type,
  other: PlanEntry.Type
): Option.Option<RecordToMergeInto> => {
  const savedAsNew = RecordReviewed.isSavedAsNew(other)
    ? Option.some(other)
    : ImportPlan.entryMergedIntoOf(plan, other)
  if (Option.isSome(savedAsNew)) {
    return RecordKeyed.sameKey(savedAsNew.value, RecordKeyed.keyOf(entry))
      ? Option.none()
      : Option.some(newRecordToMergeInto(plan, incomingMerges, entry, savedAsNew.value))
  }
  return Option.map(ImportPlan.recordMergedIntoOf(plan, other), (serverRecord) =>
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
}

/** The better of `grade` and `known`, the grade a record is known at, when it is. */
const betterGrade = (
  grade: MatchGrade.Type,
  known: Option.Option<MatchGrade.Type>
): MatchGrade.Type => Arr.min([grade, ...Option.toArray(known)], MatchGrade.bestFirst)

/**
 * `knownBy` once another incoming record that goes into the record matches
 * the entry's at `grade`: the better grade of the two. A server record the
 * search graded at least as well stays found by it.
 */
const knownAlsoAtGrade = (knownBy: KnownBy, grade: MatchGrade.Type): KnownBy =>
  Match.value(knownBy).pipe(
    Match.tag('SavedAsNewByThisImport', (known) =>
      Data.struct({ ...known, grade: Option.some(betterGrade(grade, known.grade)) })
    ),
    Match.tag('FoundBySearch', 'FoundThroughIncomingRecord', (known) =>
      betterGrade(grade, Option.some(known.grade)) === known.grade
        ? known
        : ExistingRecord.FoundThroughIncomingRecord({ grade })
    ),
    Match.tag('ChosenByReviewer', () => ExistingRecord.FoundThroughIncomingRecord({ grade })),
    Match.tag('FoundUnderDerivedId', (known) => known),
    Match.exhaustive
  )

/** The entries of a plan that another one's record matches, by key. */
type MatchedEntries = HashMap.HashMap<RecordKey.Type, PlanEntry.Type>

/** The entries of `plan` some entry's incoming matches name, found in one pass over the plan. */
const matchedEntriesOf = (plan: ImportPlan.Type): MatchedEntries => {
  const matchedKeys = HashSet.fromIterable(
    plan.entries.flatMap(({ incomingMatches }) => incomingMatches.map(({ key }) => key))
  )
  return HashSet.size(matchedKeys) === 0
    ? HashMap.empty()
    : HashMap.fromIterable(
        plan.entries
          .map((entry) => [RecordKeyed.keyOf(entry), entry] as const)
          .filter(([key]) => HashSet.has(matchedKeys, key))
      )
}

/**
 * `offered` with what the record of `match`, another entry's, goes into
 * ({@link whereOtherGoes}): a record offered already is known at the better
 * grade, and any other comes last.
 */
const withMatchOffered =
  (
    plan: ImportPlan.Type,
    incomingMerges: IncomingMerges.Type,
    matchedEntries: MatchedEntries,
    entry: PlanEntry.Type
  ) =>
  (
    offered: readonly RecordToMergeInto[],
    { key, grade }: IncomingMatch.Type
  ): readonly RecordToMergeInto[] =>
    pipe(
      HashMap.get(matchedEntries, key),
      Option.flatMap((other) => whereOtherGoes(plan, incomingMerges, offered, entry, other)),
      Option.map((record) => {
        const isOffered = offered.some(({ into }) => sameStoredResource(into, record.into))
        const all = isOffered ? offered : [...offered, record]
        return all.map((candidate) =>
          sameStoredResource(candidate.into, record.into)
            ? { ...candidate, knownBy: knownAlsoAtGrade(candidate.knownBy, grade) }
            : candidate
        )
      }),
      Option.getOrElse(() => offered)
    )

/**
 * Every record `entry`'s matches, each once: the existing ones
 * (`PlanEntry.existingRecordsOf`), and what each of its incoming matches goes
 * into now ({@link withMatchOffered}), server records before new ones.
 */
const matchedRecordsToMergeInto = (
  plan: ImportPlan.Type,
  incomingMerges: IncomingMerges.Type,
  matchedEntries: MatchedEntries,
  entry: PlanEntry.Type
): readonly RecordToMergeInto[] => {
  const existing = PlanEntry.existingRecordsOf(entry).map(existingToMergeInto)
  if (entry.incomingMatches.length === 0) return existing
  const [onServer, inImport] = Arr.partition(
    Arr.reduce(
      entry.incomingMatches,
      existing,
      withMatchOffered(plan, incomingMerges, matchedEntries, entry)
    ),
    ({ knownBy }) => knownBy._tag === 'SavedAsNewByThisImport'
  )
  return [...onServer, ...inImport]
}

/**
 * Every record `entry`'s could merge into, each once: the ones it matches
 * ({@link matchedRecordsToMergeInto}), and, for a choice that merges it into
 * an incoming record it does not match, that one, last. When that one now
 * merges into another record, the other is offered first in its place.
 */
const recordsToMergeInto = (
  plan: ImportPlan.Type,
  incomingMerges: IncomingMerges.Type,
  matchedEntries: MatchedEntries,
  entry: PlanEntry.Type
): readonly RecordToMergeInto[] => {
  const matched = matchedRecordsToMergeInto(plan, incomingMerges, matchedEntries, entry)
  const chosenInto = RecordReviewed.effectiveChoiceOf(entry).pipe(
    Option.flatMap(RecordChoice.incomingKeyIfMerge),
    Option.flatMap((key) => ImportPlan.get(plan, key))
  )
  if (Option.isNone(chosenInto)) return matched
  const goesInto = whereOtherGoes(plan, incomingMerges, matched, entry, chosenInto.value)
  if (Option.isNone(goesInto)) return matched
  const others = matched.filter(({ into }) => !sameStoredResource(into, goesInto.value.into))
  const asMatched = Option.getOrElse(
    Arr.findFirst(matched, ({ into }) => sameStoredResource(into, goesInto.value.into)),
    () => goesInto.value
  )
  if (!RecordReviewed.isSavedAsNew(chosenInto.value)) {
    return [{ ...asMatched, insteadOf: chosenInto }, ...others]
  }
  return others.length === matched.length ? [...matched, goesInto.value] : matched
}

/** The differences of a merge that takes no field whatever its choice: one list, so every such merge's are the same value. */
const NO_DIFFERENCES: readonly Difference.Type[] = []

/** Whether `recordToMergeInto`'s record is an incoming one the reviewer edited, whose edit decides its content. */
const isIntoEditedRecord = ({ knownBy }: RecordToMergeInto): boolean =>
  knownBy._tag === 'SavedAsNewByThisImport' && RecordReviewed.isEdited(knownBy.savedAsNew)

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
    differences: isIntoEditedRecord(recordToMergeInto)
      ? NO_DIFFERENCES
      : DifferencesMemo.differencesOf(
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
 * The possible merge of `entry` into the record of `record`, an edited
 * incoming one offered in place of the one `entry`'s choice names: made as
 * for one the reviewer picks, without the edit, which the merge removes
 * ({@link possibleMergeIntoPickedIncoming}). `None` for any other record.
 */
const possibleMergeInPlaceOfAnother = (
  plan: ImportPlan.Type,
  entry: PlanEntry.Type,
  record: RecordToMergeInto
): Option.Option<PossibleMerge> =>
  record.knownBy._tag === 'SavedAsNewByThisImport' &&
  Option.isSome(record.insteadOf) &&
  isIntoEditedRecord(record)
    ? Option.map(
        possibleMergeIntoPickedIncoming(
          plan,
          RecordKeyed.keyOf(entry),
          RecordKeyed.keyOf(record.knownBy.savedAsNew)
        ),
        (possibleMerge) => Data.struct({ ...possibleMerge, insteadOf: record.insteadOf })
      )
    : Option.none()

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
): PossibleMerges => {
  const matchedEntries = matchedEntriesOf(plan)
  return HashMap.fromIterable(
    Arr.filterMap(accumulatedIntoRecordsOfEach(plan), ({ entry, accumulatedIntoRecords }) => {
      const possibleMerges = recordsToMergeInto(plan, incomingMerges, matchedEntries, entry).map(
        (record) =>
          pipe(
            possibleMergeInPlaceOfAnother(plan, entry, record),
            Option.getOrElse(() =>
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
      return Arr.isNonEmptyReadonlyArray(possibleMerges)
        ? Option.some([RecordKeyed.keyOf(entry), Data.array(possibleMerges)] as const)
        : Option.none()
    })
  )
}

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
 *
 * @remarks
 * Merging into an edited record removes its edit (`ImportPlan.choose`), so
 * the merge is into that record without it.
 */
const possibleMergeIntoPickedIncoming = (
  plan: ImportPlan.Type,
  key: RecordKey.Type,
  into: RecordKey.Type
): Option.Option<PossibleMerge> => {
  const isEdited = Option.exists(ImportPlan.get(plan, into), RecordReviewed.isEdited)
  const withoutItsEdit = isEdited ? ImportPlan.setEdit(plan, into, Option.none()) : plan
  return possibleMergeOnItsOwn(withoutItsEdit, key, (entry) =>
    Option.map(
      Arr.findFirst(IncomingMerges.entriesToMergeInto(withoutItsEdit, entry), (savedAsNew) =>
        RecordKeyed.sameKey(savedAsNew, into)
      ),
      (savedAsNew) =>
        newRecordToMergeInto(withoutItsEdit, IncomingMerges.of(withoutItsEdit), entry, savedAsNew)
    )
  )
}

/**
 * What `merge`, `record`'s choice, writes before any edit: the record of
 * `possibleMerge` with what has accumulated into it applied
 * (`intoWithContributionsApplied`), then the fields `merge` takes from
 * the record's resource laid over it and the record's identifiers added
 * (`MergeSequence.intoWithContributionsApplied`), under its own id.
 */
const mergedResourceOf = (
  { intoWithContributionsApplied, knownBy }: PossibleMerge,
  record: IncomingResource.Type,
  merge: RecordChoice.Merge
): FhirResourceWithId =>
  MergeSequence.intoWithContributionsApplied(
    Arr.of(
      Contribution.TakenFields({
        into: intoWithContributionsApplied,
        incomingResource: IncomingResource.resourceOf(record),
        fieldsTaken: (knownBy._tag === 'SavedAsNewByThisImport'
          ? Contribution.mergeAsCounted(merge, knownBy.savedAsNew)
          : merge
        ).fieldsTaken,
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
 * What `plan` writes for `entry`'s record saved as new, before any edit: its
 * resource with what the records merged into it contribute applied, in merge
 * order. It has no id until it is written.
 */
const newRecordAsWritten = (plan: ImportPlan.Type, entry: PlanEntry.Type): FhirResource => {
  const contributions = pipe(
    IncomingRecord.inMergeOrder(plan.entries),
    Arr.filter((merging) =>
      Option.exists(ImportPlan.entryMergedIntoOf(plan, merging), (mergedInto) =>
        RecordKeyed.sameKey(mergedInto, RecordKeyed.keyOf(entry))
      )
    ),
    Arr.filterMap((merging) => ImportPlan.contributionIfMergeOf(plan, merging))
  )
  return Arr.isNonEmptyReadonlyArray(contributions)
    ? {
        ...ContributionsMemo.intoWithContributionsApplied(plan.contributionsMemo, contributions),
        id: null,
      }
    : IncomingResource.resourceOf(entry)
}

/**
 * The resource an edit of `entry`'s record starts from: its edit, when it
 * has one; else, when its choice in force merges into another record, what
 * the merge writes ({@link mergedResourceOf}), under that record's id; else
 * its own resource, which has no id until it is written, with what the
 * records merged into it contribute ({@link newRecordAsWritten}).
 *
 * @param review - The plan and its possible merges (`Review`)
 *
 * @remarks
 * An edit replaces the content of what its record writes whole
 * (`Contribution`), so it starts from what is written: an edit of a merge
 * keeps every field only the record merged into holds, and an edit of a
 * record others merge into keeps every field they brought. Records after an
 * edited merge in merge order still lay their taken fields over the edit. A
 * change to where an edit starts removes it (`PlanEntry.keepsEdit`,
 * `ImportPlan.choose`, `setEdit`).
 */
const resourceEditStartsFrom = (
  {
    plan,
    possibleMerges,
  }: { readonly plan: ImportPlan.Type; readonly possibleMerges: PossibleMerges },
  entry: PlanEntry.Type
): FhirResource =>
  pipe(
    RecordReviewed.editIfAny(entry),
    Option.orElse(() =>
      Option.flatMap(RecordReviewed.effectiveChoiceIfMerge(entry), (merge) =>
        Option.map(
          possibleMergeChosen(possibleMerges, RecordKeyed.keyOf(entry), merge),
          (possibleMerge) => mergedResourceOf(possibleMerge, entry, merge)
        )
      )
    ),
    Option.getOrElse(() => newRecordAsWritten(plan, entry))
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
