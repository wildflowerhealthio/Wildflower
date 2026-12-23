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
  sameStoredResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import { dedupeInOrderBy, onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Data, Option } from 'effect'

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
   * The record's identity matches that are filed under another patient than
   * it. It takes the rest of the import to tell, so {@link make} gives none
   * and `suggestPlan` fills it (`identityMatchesOfAnotherPatient`,
   * {@link withIdentityMatchesOfAnotherPatient}).
   */
  readonly identityMatchesOfAnotherPatient: readonly FhirResourceWithId[]
}

/**
 * One incoming record, what the server holds of it, and the id its record
 * is written under if it is saved as new ({@link Parts}).
 *
 * @remarks
 * A class, so that it is record keyed (`RecordKeyed.Type`), holds its
 * record's incoming resource (`IncomingResource.Type`) and is of a member
 * of file sets (`FileSetMember.Type`), each by asking its record, and only
 * {@link make}, {@link nothingFound} and
 * {@link withIdentityMatchesOfAnotherPatient} make one.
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
 * record under its derived id, and its id if saved as new. That id is its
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
  }: Pick<Parts, 'record' | 'searchResult' | 'serverRecordUnderDerivedId'>
): Type =>
  new RecordWithCandidates({
    record,
    searchResult,
    serverRecordUnderDerivedId,
    idIfSavedAsNew: Option.match(serverRecordUnderDerivedId, {
      onNone: () => IncomingRecord.provisionalIdOf(record).id,
      onSome: () => mintId(),
    }),
    identityMatchesOfAnotherPatient: [],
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
    identityMatchesOfAnotherPatient: [],
  })

/** The server resources the record's search found exactly, by identifier: each carries an identifier of the record. */
const resourcesFoundExactlyByIdentifier = (
  recordWithCandidates: Pick<Parts, 'searchResult'>
): readonly FhirResourceWithId[] =>
  ResourceMatch.resourcesFoundExactlyByIdentifierOf(recordWithCandidates.searchResult)

/**
 * The record's identity matches, the server records that say they are of the
 * same entity as it, by an identifier in common or by its derived id: the
 * resources found exactly by identifier and the one under its derived id,
 * each once by literal reference. Sources reuse numbers, so one can be a
 * stranger's.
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

/** What a record's matches are graded from: its resource, what was found for it, and which of that is another patient's. */
type Graded = Pick<
  Parts,
  'record' | 'searchResult' | 'serverRecordUnderDerivedId' | 'identityMatchesOfAnotherPatient'
>

/** Whether `identityMatch` is one of the record's identity matches filed under another patient (`Parts`' `identityMatchesOfAnotherPatient`). */
const isIdentityMatchOfAnotherPatient = (
  recordWithCandidates: Pick<Parts, 'identityMatchesOfAnotherPatient'>,
  identityMatch: FhirResourceWithId
): boolean =>
  recordWithCandidates.identityMatchesOfAnotherPatient.some((ofAnotherPatient) =>
    sameStoredResource(ofAnotherPatient, identityMatch)
  )

/**
 * The record's identity matches ({@link identityMatchesOf}), each at its
 * grade, the one answer to how sure it is that the two are records of one
 * entity: `possible` for one filed under another patient
 * ({@link isIdentityMatchOfAnotherPatient}), else the grade the matcher
 * gives it as an exact match (`ResourceMatch.gradeExactMatches`).
 */
const gradedIdentityMatchesOf = (
  recordWithCandidates: Graded
): readonly ResourceMatch.GradedMatch[] =>
  ResourceMatch.gradeExactMatches(
    MatchQuery.fromResource(IncomingResource.resourceOf(recordWithCandidates.record)),
    identityMatchesOf(recordWithCandidates)
  ).map(({ resource: identityMatch, grade }): ResourceMatch.GradedMatch => ({
    resource: identityMatch,
    grade: isIdentityMatchOfAnotherPatient(recordWithCandidates, identityMatch)
      ? 'possible'
      : grade,
  }))

/** The record's only identity match, when it is graded `certain` ({@link gradedIdentityMatchesOf}). */
const certainIdentityMatchOf = (recordWithCandidates: Graded): Option.Option<FhirResourceWithId> =>
  onlyElement(gradedIdentityMatchesOf(recordWithCandidates)).pipe(
    Option.filter(({ grade }) => grade === 'certain'),
    Option.map(({ resource }) => resource)
  )

/**
 * Every server record matched to the record, each at its grade: its
 * identity matches ({@link gradedIdentityMatchesOf}), then its fuzzy matches
 * at the grade the search gave them, best grade first.
 */
const gradedMatchesOf = (recordWithCandidates: Graded): readonly ResourceMatch.GradedMatch[] => [
  ...gradedIdentityMatchesOf(recordWithCandidates),
  ...ResourceMatch.fuzzyMatchesOf(recordWithCandidates.searchResult),
]

/** `recordWithCandidates` with `identityMatchesOfAnotherPatient` as its identity matches filed under another patient. */
const withIdentityMatchesOfAnotherPatient = (
  recordWithCandidates: Type,
  identityMatchesOfAnotherPatient: readonly FhirResourceWithId[]
): Type =>
  new RecordWithCandidates({
    record: recordWithCandidates.record,
    searchResult: recordWithCandidates.searchResult,
    serverRecordUnderDerivedId: recordWithCandidates.serverRecordUnderDerivedId,
    idIfSavedAsNew: recordWithCandidates.idIfSavedAsNew,
    identityMatchesOfAnotherPatient,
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
  gradedIdentityMatchesOf,
  gradedMatchesOf,
  isIdentityMatchOfAnotherPatient,
  resourcesFoundExactlyByIdentifier,
  make,
  probableFuzzyMatchesOf,
  identityMatchesOf,
  nothingFound,
  withIdentityMatchesOfAnotherPatient,
}
export type { Parts, Type }
