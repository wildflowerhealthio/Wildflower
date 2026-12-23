/**
 * A record with candidates: an incoming record beside what the server holds of it,
 * and the id its record is written under if it is saved as new. Find candidates
 * decides that id.
 *
 * @packageDocumentation
 */
import { MatchGrade, MatchQuery, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResourceWithId,
  literalReferenceOf,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import { dedupeInOrderBy } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, Option } from 'effect'

import * as FileSetMember from '../records/file-set-member.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import * as IncomingResource from '../records/incoming-resource.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'

/**
 * What a record with candidates is made of: every field of
 * {@link RecordWithCandidates}.
 *
 * @remarks
 * `searchResult` is what `ResourceMatch.search` found for it:
 * exact matches by identifier, fuzzy matches by name, or nothing.
 * `serverRecordUnderDerivedId` is read for every record whose provisional id
 * is derived (`ProvisionalId.Derived`), whatever was found for it by
 * identifier; `None` when its id is minted or the server holds nothing there.
 * `idIfSavedAsNew` follows from it ({@link make}).
 */
interface Parts {
  readonly record: IncomingRecord.Type
  readonly searchResult: ResourceMatch.SearchResult
  readonly serverRecordUnderDerivedId: Option.Option<FhirResourceWithId>
  readonly idIfSavedAsNew: string
  /**
   * The record's identity matches ({@link identityMatchesOf}), in that
   * order, each at its grade as a record of the same entity:
   *
   * - `certain` for the only one;
   * - `probable` for each of several;
   * - `possible` for a Patient born another day than the record's
   *   (`ResourceMatch.gradeExactMatches` gives these three);
   * - `possible` for one filed under another patient than the record
   *   (`gradeIdentityMatches`), which only the whole import's candidates
   *   can tell.
   */
  readonly gradedIdentityMatches: readonly ResourceMatch.GradedMatch[]
}

/**
 * One incoming record, what the server holds of it, and the id its record
 * is written under if it is saved as new ({@link Parts}).
 *
 * @remarks
 * A class, so that it is record keyed (`RecordKeyed.Type`), holds its
 * record's incoming resource (`IncomingResource.Type`) and is of a member
 * of file sets (`FileSetMember.Type`), each by asking its record, and only
 * {@link make} and {@link nothingFound} make one.
 */
class RecordWithCandidates
  extends Data.Class<Parts>
  implements RecordKeyed.Type, IncomingResource.Type, FileSetMember.Type
{
  /** The key of its record. */
  [RecordKeyed.symbol](): RecordKey.Type {
    return RecordKeyed.keyOf(this.record)
  }

  /** The incoming resource of its record. */
  [IncomingResource.symbol](): FhirResourceWithoutId {
    return IncomingResource.resourceOf(this.record)
  }

  /** Its record's membership of file sets. */
  [FileSetMember.symbol](): FileSetMember.Membership {
    return FileSetMember.membershipOf(this.record)
  }
}

/** A record with candidates ({@link RecordWithCandidates}). */
type Type = RecordWithCandidates

/**
 * `record` beside what was found for it: its `searchResult`, the server
 * record under its derived id, its identity matches graded as the matcher
 * grades exact matches (`ResourceMatch.gradeExactMatches`), and its id if
 * saved as new. That id is its
 * provisional id (`IncomingRecord.provisionalIdOf`) unless a server record
 * sits under it (`serverRecordUnderDerivedId`). A record is never saved as
 * new under an id a server record holds; it draws a fresh id instead.
 *
 * @param mintId - Draws one id each time it is called; `ProvisionalId.randomResourceId`
 *   outside tests. Called once when a server record sits under the
 *   provisional id, and not otherwise.
 */
const make = (
  mintId: () => string,
  {
    record,
    searchResult,
    serverRecordUnderDerivedId,
  }: Omit<Parts, 'idIfSavedAsNew' | 'gradedIdentityMatches'>
): Type =>
  new RecordWithCandidates({
    record,
    searchResult,
    serverRecordUnderDerivedId,
    idIfSavedAsNew: Option.match(serverRecordUnderDerivedId, {
      onNone: () => IncomingRecord.provisionalIdOf(record).id,
      onSome: () => mintId(),
    }),
    gradedIdentityMatches: ResourceMatch.gradeExactMatches(
      MatchQuery.fromResource(IncomingResource.resourceOf(record)),
      identityMatchesOf({ searchResult, serverRecordUnderDerivedId })
    ),
  })

/**
 * `record` with nothing found: nothing by search, and nothing under its derived
 * id. Nothing sits under its provisional id, so that is its id if saved as
 * new ({@link make}), and no id is drawn.
 */
const nothingFound = (record: IncomingRecord.Type): Type =>
  new RecordWithCandidates({
    record,
    searchResult: ResourceMatch.NothingFound(),
    serverRecordUnderDerivedId: Option.none(),
    idIfSavedAsNew: IncomingRecord.provisionalIdOf(record).id,
    gradedIdentityMatches: [],
  })

/** The server resources the record's search found exactly, by identifier: each carries an identifier of the record. */
const resourcesFoundExactlyByIdentifier = (
  recordWithCandidates: Pick<Parts, 'searchResult'>
): readonly FhirResourceWithId[] =>
  ResourceMatch.resourcesFoundExactlyByIdentifierOf(recordWithCandidates.searchResult)

/**
 * The record's identity matches, the server records taken to be about the same
 * entity as it: the resources
 * found exactly by identifier and the one under its derived id, each once by
 * literal reference.
 */
const identityMatchesOf = (
  recordWithCandidates: Pick<Parts, 'searchResult' | 'serverRecordUnderDerivedId'>
): readonly FhirResourceWithId[] =>
  dedupeInOrderBy(
    [
      ...resourcesFoundExactlyByIdentifier(recordWithCandidates),
      ...Option.toArray(recordWithCandidates.serverRecordUnderDerivedId),
    ],
    literalReferenceOf
  )

/**
 * The record's identity match graded `certain` (`Parts`'
 * `gradedIdentityMatches`); `None` when it has no identity match, or none of
 * them is certain.
 */
const certainIdentityMatchOf = (
  recordWithCandidates: Pick<Parts, 'gradedIdentityMatches'>
): Option.Option<FhirResourceWithId> =>
  Arr.findFirst(
    recordWithCandidates.gradedIdentityMatches,
    ({ grade }) => grade === 'certain'
  ).pipe(Option.map(({ resource }) => resource))

/**
 * Every server record matched to the record, each at its grade: its
 * identity matches (`Parts`' `gradedIdentityMatches`), then its fuzzy
 * matches at the grade the search gave them, best grade first.
 */
const gradedMatchesOf = (
  recordWithCandidates: Pick<Parts, 'gradedIdentityMatches' | 'searchResult'>
): readonly ResourceMatch.GradedMatch[] => [
  ...recordWithCandidates.gradedIdentityMatches,
  ...ResourceMatch.fuzzyMatchesOf(recordWithCandidates.searchResult),
]

/**
 * `recordWithCandidates` with each identity match `isOnlyPossible` holds
 * for graded `possible`, and every other at the grade it has.
 */
const withIdentityMatchesGradedPossibleWhere = (
  recordWithCandidates: Type,
  isOnlyPossible: (identityMatch: FhirResourceWithId) => boolean
): Type =>
  new RecordWithCandidates({
    record: recordWithCandidates.record,
    searchResult: recordWithCandidates.searchResult,
    serverRecordUnderDerivedId: recordWithCandidates.serverRecordUnderDerivedId,
    idIfSavedAsNew: recordWithCandidates.idIfSavedAsNew,
    gradedIdentityMatches: recordWithCandidates.gradedIdentityMatches.map(
      ({ resource: identityMatch, grade }): ResourceMatch.GradedMatch => ({
        resource: identityMatch,
        grade: isOnlyPossible(identityMatch) ? 'possible' : grade,
      })
    ),
  })

/**
 * The fuzzy matches a suggestion counts: those graded so they may not need
 * more review (`MatchGrade.mayNotNeedAdditionalReview`), best grade first. A
 * `possible` match is not one.
 */
const probableFuzzyMatchesOf = (
  recordWithCandidates: Pick<Parts, 'searchResult'>
): readonly FhirResourceWithId[] =>
  ResourceMatch.fuzzyMatchesOf(recordWithCandidates.searchResult)
    .filter(({ grade }) => MatchGrade.mayNotNeedAdditionalReview(grade))
    .map(({ resource }) => resource)

export {
  certainIdentityMatchOf,
  gradedMatchesOf,
  resourcesFoundExactlyByIdentifier,
  make,
  probableFuzzyMatchesOf,
  identityMatchesOf,
  nothingFound,
  withIdentityMatchesGradedPossibleWhere,
}
export type { Parts, Type }
