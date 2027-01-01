/**
 * A plan entry: the import plan's entry for one incoming record. It holds
 * the record, what is suggested for it, which holds the server records
 * matched to it, and what the reviewer chose.
 *
 * @packageDocumentation
 */
import { MatchBasis, type ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { localResourceId } from '@wildflowerhealthio/fhir-r4/identity'
import {
  type FhirResource,
  sameStoredResource,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, Equal, Option } from 'effect'

import * as ExistingRecord from '../candidates/existing-record.ts'
import * as FileSetMember from '../records/file-set-member.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import * as IncomingResource from '../records/incoming-resource.ts'
import * as RecordDesignation from '../records/record-designation.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'
import * as RecordChoice from './record-choice.ts'
import * as RecordReviewed from './record-reviewed.ts'
import * as Suggestion from './suggestion.ts'

/**
 * The plan's entry for one incoming record: the record, its suggestion,
 * and what the reviewer made of it.
 *
 * @remarks
 * `record` is the incoming record whole, as Group settled it from its
 * file-set records, given candidates, suggested and written by its
 * resource (`IncomingResource.resourceOf`). `suggestion` is the choice the
 * plan defaults the record to and why; its reason holds the record's
 * matches, which {@link matchesOf} reads. `chosen` is the reviewer's
 * choice, over the suggestion's. `edit` is the reviewer's edit of the
 * record's resource, which replaces that resource as it stands.
 *
 * A class, so that it is keyed (`RecordKeyed.Type`), holds its record's
 * designation (`RecordDesignation.Type`) and file sets
 * (`FileSetMember.Type`), and holds its record as reviewed
 * (`RecordReviewed.Type`), which takes holding the record's incoming
 * resource (`IncomingResource.Type`). An object spread of one is no entry, so each
 * `with…` below goes through {@link withChanges}.
 */
class PlanEntry
  extends Data.Class<{
    readonly record: IncomingRecord.Type
    readonly suggestion: Suggestion.Type
    readonly chosen: Option.Option<RecordChoice.Type>
    readonly edit: Option.Option<FhirResource>
  }>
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

/**
 * The entry of `record` as suggested `suggestion`: nothing chosen and
 * nothing edited. The record's matches are those `suggestion`'s reason
 * holds ({@link matchesOf}).
 */
const make = (record: IncomingRecord.Type, suggestion: Suggestion.Type): Type =>
  new PlanEntry({
    record,
    suggestion,
    chosen: Option.none(),
    edit: Option.none(),
  })

/**
 * `entry` with `changes`: the only two things of an entry that change once
 * it is made, what the reviewer made of it.
 */
const withChanges = (entry: Type, changes: Partial<Pick<Type, 'chosen' | 'edit'>>): Type =>
  new PlanEntry({
    record: entry.record,
    suggestion: entry.suggestion,
    chosen: changes.chosen ?? entry.chosen,
    edit: changes.edit ?? entry.edit,
  })

/**
 * The server records matched to `entry`'s record, each once, best grade
 * first: those its suggestion's reason holds (`Suggestion.matchesOf`), the
 * one place an entry keeps them. None for a record with no match.
 */
const matchesOf = (entry: Type): readonly ResourceMatch.Type[] =>
  Suggestion.matchesOf(entry.suggestion.reason)

/**
 * Whether a server record matched to `entry`'s record by identifier may be
 * its own: no evidence says the two are different entities
 * (`evidenceOfDifferentEntities`). Such a record goes to the server record,
 * never into another incoming one.
 */
const hasIdentityMatchThatMayBeItsOwn = (entry: Type): boolean =>
  matchesOf(entry).some(
    ({ basis }) =>
      MatchBasis.$is('ByIdentifier')(basis) && Option.isNone(basis.evidenceOfDifferentEntities)
  )

/**
 * What keeps the ids {@link deterministicNextIdByHashing} gives apart from
 * the ids derived for a source's records: it is hashed where a source's
 * system is. It names no identifier system, and no identifier carries it.
 */
const NEXT_ID_HASH_SALT = 'importer-core: the next id after one a match sits under'

/**
 * The id to try after `id` for a record of `resourceType` saved as new,
 * when a match of it sits under `id`: a hash of `id`
 * (`localResourceId`), so the same each time, and a valid id however long
 * `id` is.
 */
const deterministicNextIdByHashing = (resourceType: string, id: string): string =>
  localResourceId(NEXT_ID_HASH_SALT, resourceType, id)

/**
 * The id `entry`'s record is written under if it is saved as new: its
 * provisional id (`IncomingRecord.provisionalIdOf`), unless a match of its
 * type sits under that id; then the first id after it
 * ({@link deterministicNextIdByHashing}) that no match sits under. So saving a record as
 * new never replaces a server record it is matched to.
 *
 * @remarks
 * A function of the entry alone, whose record and matches never change, so
 * every read gives the same id. The server record under a record's derived
 * id is always among its matches (`gradeCandidatesOfRecord`).
 */
const idIfSavedAsNew = (entry: Type): string => {
  const resourceType = IncomingResource.resourceTypeOf(entry)
  const idsOfMatches = new Set(
    matchesOf(entry)
      .filter(({ resource }) => resource.resourceType === resourceType)
      .map(({ resource }) => resource.id)
  )
  let id = IncomingRecord.provisionalIdOf(entry.record).id
  while (idsOfMatches.has(id)) id = deterministicNextIdByHashing(resourceType, id)
  return id
}

/**
 * Whether an edit made under `before`'s effective choice
 * (`RecordReviewed.effectiveChoiceOf`) still stands under
 * `after`'s, one entry under two choices: it does when both go into the
 * same record, by a merge or a combination
 * (`RecordChoice.mergesIntoSameRecord`), whatever fields each takes, or
 * neither goes into another record. No choice goes into nothing, as don't
 * add does.
 *
 * @remarks
 * So a combination into an incoming record removes the record's edit:
 * nothing is written for the record from then on.
 */
const keepsEdit = (before: Type, after: Type): boolean => {
  const choiceBefore = Option.getOrElse(
    RecordReviewed.effectiveChoiceOf(before),
    RecordChoice.DontAdd
  )
  const choiceAfter = Option.getOrElse(
    RecordReviewed.effectiveChoiceOf(after),
    RecordChoice.DontAdd
  )
  return RecordChoice.mergesIntoSameRecord(choiceBefore, choiceAfter)
}

/**
 * `entry` with the reviewer's `choice`: `entry` itself when the choice it
 * holds already equals `choice` (`Equal`: a merge equals only a merge into
 * the same existing record object, taking the same fields, or into the
 * incoming record under the same key).
 *
 * @remarks
 * An edit only means something over the resource it was made from, so a
 * choice it does not stand under ({@link keepsEdit} false) removes the
 * edit. The edits of later records into the same existing record, which
 * the choice can move too, are the plan's to remove (`ImportPlan.choose`).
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
 * The id `entry`'s effective choice (`RecordReviewed.effectiveChoiceOf`)
 * adds its record under: the existing record's for merge into existing,
 * its id if saved as new ({@link idIfSavedAsNew}) for save as new. `None` for
 * don't add, for no choice, and for a combination into an incoming record,
 * which adds nothing of the entry's own.
 *
 * @remarks
 * Read off the entry alone. Resolve reads the plan's `ImportPlan.idIfAdded`,
 * which asks this of the record's terminal entry, so a record combined into
 * an incoming record has the id its terminal record is added under.
 */
const idIfAdded = (entry: Type): Option.Option<string> =>
  Option.flatMap(
    RecordReviewed.effectiveChoiceOf(entry),
    RecordChoice.match({
      MergeIntoExistingRecord: ({ existing }) => Option.some(existing.id),
      CombineIntoIncomingRecord: () => Option.none(),
      SaveAsNewRecord: () => Option.some(idIfSavedAsNew(entry)),
      DontAdd: () => Option.none(),
    })
  )

/**
 * Every existing record `entry`'s record could merge into, each stored
 * resource once (`sameStoredResource`, the first one listed), each with how
 * the plan knows of it:
 *
 * - what matches it (`Matched`), each on its basis: the record's matches
 *   ({@link matchesOf}), best grade first, `possible`
 *   ones included;
 * - then those matched to a record it may be one person with
 *   (`MatchedThroughAnother`, `Suggestion.Reason`'s `SamePersonMayBeExisting`);
 * - then the existing record the reviewer's own choice merges into
 *   (`ChosenByReviewer`), when none of those is it.
 *
 * @remarks
 * Every match is listed, though a suggestion pre-selects only a certain
 * one (`suggestRecord`).
 */
const existingRecordsToMergeInto = (entry: Type): readonly ExistingRecord.Type[] =>
  Arr.dedupeWith(
    [
      ...matchesOf(entry).map(({ resource, basis }): ExistingRecord.Type => ({
        resource,
        knownBy: ExistingRecord.Matched({ basis }),
      })),
      ...(entry.suggestion.reason._tag === 'SamePersonMayBeExisting'
        ? entry.suggestion.reason.existingRecords
        : []
      ).map((resource): ExistingRecord.Type => ({
        resource,
        knownBy: ExistingRecord.MatchedThroughAnother(),
      })),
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
  existingRecordsToMergeInto,
  hasIdentityMatchThatMayBeItsOwn,
  idIfAdded,
  idIfSavedAsNew,
  keepsEdit,
  make,
  matchesOf,
  reviewedResourceIfChosen,
  withChoice,
  withChoiceCleared,
  withEdit,
}
export type { Type }
