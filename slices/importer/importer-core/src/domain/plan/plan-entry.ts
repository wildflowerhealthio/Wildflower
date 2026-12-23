/**
 * A plan entry: the import plan's entry for one incoming record. It holds
 * the record, what the server holds of it, what is suggested
 * for it, and what the reviewer chose.
 *
 * @packageDocumentation
 */
import { MatchGrade, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResource,
  sameStoredResource,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, Equal, Option } from 'effect'

import * as ExistingRecord from '../candidates/existing-record.ts'
import type * as IncomingMatch from '../candidates/incoming-match.ts'
import type * as RecordWithCandidates from '../candidates/record-with-candidates.ts'
import * as FileSetMember from '../records/file-set-member.ts'
import * as IncomingResource from '../records/incoming-resource.ts'
import * as RecordDesignation from '../records/record-designation.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'
import * as RecordChoice from './record-choice.ts'
import * as RecordReviewed from './record-reviewed.ts'
import type * as Suggestion from './suggestion.ts'

/**
 * The plan's entry for one incoming record: the record with candidates, its
 * suggestion, and what the reviewer made of it.
 *
 * @remarks
 * `record` is the incoming record whole, as Group settled it from its file-set records, given candidates, suggested
 * and written by its resource (`IncomingResource.resourceOf`).
 * `idIfSavedAsNew` is the id the record is written under if it is saved as
 * new. Find candidates decides it (`RecordWithCandidates.make`), and a pick
 * of the server record under it decides it again (`chooseExisting`). `chosen` is the reviewer's
 * choice, over the suggestion's. `edit` is the reviewer's edit of the
 * record's resource, which replaces that resource as it stands.
 * `incomingMatches` are the other records of the import it matches, found
 * as it was suggested; none for a type with no name rule.
 *
 * A class, so that it is keyed (`RecordKeyed.Type`), holds its record's
 * designation (`RecordDesignation.Type`) and file sets
 * (`FileSetMember.Type`), and holds its record as reviewed
 * (`RecordReviewed.Type`), which takes holding the record's incoming
 * resource (`IncomingResource.Type`). An object spread of one is no entry, so each
 * `with…` below goes through {@link withChanges}.
 */
class PlanEntry
  extends Data.Class<
    RecordWithCandidates.Parts & {
      readonly incomingMatches: readonly IncomingMatch.Type[]
      readonly suggestion: Suggestion.Type
      readonly chosen: Option.Option<RecordChoice.Type>
      readonly edit: Option.Option<FhirResource>
    }
  >
  implements
    RecordKeyed.Type,
    IncomingResource.Type,
    RecordDesignation.Type,
    FileSetMember.Type,
    RecordReviewed.Type
{
  /** The key of the entry's record. */
  [RecordKeyed.symbol](): RecordKey.Type {
    return RecordKeyed.keyOf(this.record)
  }

  /** The incoming resource of the entry's record: never the reviewer's edit (`RecordReviewed.reviewedResourceOf`). */
  [IncomingResource.symbol](): FhirResourceWithoutId {
    return IncomingResource.resourceOf(this.record)
  }

  /** The designation of the entry's record. */
  [RecordDesignation.symbol](): string {
    return RecordDesignation.designationOf(this.record)
  }

  /** The file sets the entry's record is in. */
  [FileSetMember.symbol](): FileSetMember.Membership {
    return FileSetMember.membershipOf(this.record)
  }

  /** What review made of the entry's record: the entry itself, which holds the `suggestion`, `chosen` and `edit`. */
  [RecordReviewed.symbol](): RecordReviewed.Review {
    return this
  }
}

/** A plan entry ({@link PlanEntry}). */
type Type = PlanEntry

/** The entry of `recordWithCandidates` as suggested `suggestion`, beside its `incomingMatches`, none when left out: nothing chosen and nothing edited. */
const make = (
  { record, searchResult, serverRecordUnderDerivedId, idIfSavedAsNew }: RecordWithCandidates.Parts,
  suggestion: Suggestion.Type,
  incomingMatches: readonly IncomingMatch.Type[] = []
): Type =>
  new PlanEntry({
    record,
    searchResult,
    serverRecordUnderDerivedId,
    idIfSavedAsNew,
    incomingMatches,
    suggestion,
    chosen: Option.none(),
    edit: Option.none(),
  })

/**
 * `entry` with `changes`: the only three things of an entry that change once
 * it is made, what the reviewer made of it and its id if saved as new.
 */
const withChanges = (
  entry: Type,
  changes: Partial<Pick<Type, 'chosen' | 'edit' | 'idIfSavedAsNew'>>
): Type =>
  new PlanEntry({
    record: entry.record,
    searchResult: entry.searchResult,
    serverRecordUnderDerivedId: entry.serverRecordUnderDerivedId,
    idIfSavedAsNew: changes.idIfSavedAsNew ?? entry.idIfSavedAsNew,
    incomingMatches: entry.incomingMatches,
    suggestion: entry.suggestion,
    chosen: changes.chosen ?? entry.chosen,
    edit: changes.edit ?? entry.edit,
  })

/** `entry` with `idIfSavedAsNew` in place of its own. */
const withIdIfSavedAsNew = (entry: Type, idIfSavedAsNew: string): Type =>
  withChanges(entry, { idIfSavedAsNew })

/**
 * Whether an edit made under `before`'s effective choice
 * (`RecordReviewed.effectiveChoiceOf`) still stands under
 * `after`'s, one entry under two choices: it does when both merge into the
 * same record (`RecordChoice.mergesIntoSameRecord`), whatever fields each
 * takes, or neither merges.
 */
const keepsEdit = (before: Type, after: Type): boolean =>
  Option.getEquivalence(RecordChoice.mergesIntoSameRecord)(
    RecordReviewed.effectiveChoiceIfMerge(before),
    RecordReviewed.effectiveChoiceIfMerge(after)
  )

/**
 * `entry` with the reviewer's `choice`: `entry` itself when the choice it
 * holds already equals `choice` (`Equal`: a merge equals only a merge into
 * the same record, one existing record object or one key, taking the same
 * fields).
 *
 * @remarks
 * An edit only means something over the resource it was made from, so a
 * choice it does not stand under ({@link keepsEdit} false) removes the
 * edit. The edits of other records, whose start the choice can move too,
 * are the plan's to remove (`ImportPlan.choose`).
 *
 * Giving back `entry` itself keeps what resolving found for it, and for
 * every record that can reach it, the objects they were.
 */
const withChoice = (entry: Type, choice: RecordChoice.Type): Type => {
  if (Option.exists(entry.chosen, (alreadyChosen) => Equal.equals(alreadyChosen, choice))) {
    return entry
  }
  const chosen = withChanges(entry, { chosen: Option.some(choice) })
  return keepsEdit(entry, chosen) ? chosen : withEdit(chosen, Option.none())
}

/**
 * `entry` with the reviewer's choice cleared, back to its suggestion.
 *
 * @remarks
 * As for {@link withChoice}: a reset the edit does not stand under
 * ({@link keepsEdit} false) removes the edit.
 */
const withChoiceCleared = (entry: Type): Type => {
  const cleared = withChanges(entry, { chosen: Option.none() })
  return keepsEdit(entry, cleared) ? cleared : withEdit(cleared, Option.none())
}

/** `entry` edited to `edit`, or with its edit cleared by `None`. */
const withEdit = (entry: Type, edit: Option.Option<FhirResource>): Type =>
  withChanges(entry, { edit })

/**
 * `entry`'s resource as reviewed once `choice` is made
 * (`RecordReviewed.reviewedResourceOf` of {@link withChoice}): the resource a choice
 * on offer brings. That is its edit when `choice` keeps it, else its
 * record's resource, since `choice` removes the edit. A choice offered
 * beside an edit reads its values and differences off it.
 */
const reviewedResourceIfChosen = (entry: Type, choice: RecordChoice.Type): FhirResource =>
  RecordReviewed.reviewedResourceOf(withChoice(entry, choice))

/**
 * The existing records `searchResult` found, each at the grade the search
 * gave it (`ResourceMatch.gradedMatchesOf`), in the search's order.
 */
const existingRecordsFoundBy = (
  searchResult: ResourceMatch.SearchResult
): readonly ExistingRecord.Type[] =>
  ResourceMatch.gradedMatchesOf(searchResult).map(({ resource, grade }): ExistingRecord.Type => ({
    resource,
    knownBy: ExistingRecord.FoundBySearch({ grade }),
  }))

/**
 * The existing record `entry`'s suggestion merges into through an incoming
 * match, at the best grade of those; `None` for a suggestion that merges
 * into none, or an entry with no incoming match.
 *
 * @remarks
 * It stays the suggestion's though the other record goes elsewhere since, so
 * it is always among {@link existingRecordsOf}.
 */
const existingRecordSuggestedThroughMatch = (entry: Type): Option.Option<ExistingRecord.Type> =>
  Option.all({
    resource: Option.flatMap(entry.suggestion.choice, RecordChoice.existingIfMerge),
    grade: Arr.head(
      Arr.sort(
        entry.incomingMatches.map(({ grade }) => grade),
        MatchGrade.bestFirst
      )
    ),
  }).pipe(
    Option.map(({ resource, grade }) => ({
      resource,
      knownBy: ExistingRecord.FoundThroughIncomingRecord({ grade }),
    }))
  )

/**
 * Every existing record `entry`'s record could merge into, each stored resource once
 * (`sameStoredResource`, the first one listed): what its search found
 * ({@link existingRecordsFoundBy}), `possible` fuzzy matches included; then the record
 * stored under its derived id, when the search did not find that stored resource;
 * then the one its suggestion merges into through an incoming match
 * ({@link existingRecordSuggestedThroughMatch}); then the existing record the
 * reviewer's own choice merges into, when none of those is it.
 */
const existingRecordsOf = (entry: Type): readonly ExistingRecord.Type[] =>
  Arr.dedupeWith(
    [
      ...existingRecordsFoundBy(entry.searchResult),
      ...Option.toArray(entry.serverRecordUnderDerivedId).map((resource): ExistingRecord.Type => ({
        resource,
        knownBy: ExistingRecord.FoundUnderDerivedId(),
      })),
      ...Option.toArray(existingRecordSuggestedThroughMatch(entry)),
      ...Option.toArray(
        Option.filter(entry.chosen, RecordChoice.is('MergeIntoExistingRecord'))
      ).map(({ existing }): ExistingRecord.Type => ({
        resource: existing,
        knownBy: ExistingRecord.ChosenByReviewer(),
      })),
    ],
    (left, right) => sameStoredResource(left.resource, right.resource)
  )

export {
  existingRecordsOf,
  keepsEdit,
  make,
  reviewedResourceIfChosen,
  withChoice,
  withChoiceCleared,
  withEdit,
  withIdIfSavedAsNew,
}
export type { Type }
