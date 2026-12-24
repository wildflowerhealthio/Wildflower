/**
 * A record with candidates: an incoming record beside what the server holds of it,
 * and the id its record is written under if it is saved as new. Find candidates
 * decides that id.
 *
 * @packageDocumentation
 */
import {
  gradeExactMatches,
  MatchBasis,
  MatchGrade,
  MatchQuery,
  type PatientOfQuery,
  ResourceMatch,
} from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResourceWithId,
  literalReferenceOf,
  type FhirResourceWithoutId,
  sameStoredResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import { dedupeInOrderBy, onlyElement } from '@wildflowerhealthio/kitchen-sink'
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
   * The record's identity matches, the server records that say they are of
   * the same entity as it, by an identifier in common or by its derived id:
   * the resources found exactly by identifier and the one under its derived
   * id, each once by literal reference. Each is held with what it is a match
   * on (`MatchBasis.Type`), the one answer to how sure it is that the two
   * are records of one entity. Sources reuse numbers, so one can be a
   * stranger's.
   *
   * @remarks
   * {@link make} grades them by what the record and they say alone.
   * Telling a record of another patient apart takes the rest of the import,
   * so `suggestPlan` grades them again knowing the record's patient
   * ({@link withIdentityMatchesGraded}) before any record is suggested.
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
 * {@link make}, {@link nothingFound} and
 * {@link withIdentityMatchesGraded} make one.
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

/** What a record's identity matches are read from: its resource, and what was found for it. */
type Found = Pick<Parts, 'record' | 'searchResult' | 'serverRecordUnderDerivedId'>

/**
 * The identity matches of a record for which `found` was found, each with
 * what it is a match on (`gradeExactMatches`): the resources found exactly
 * by identifier and the one under its derived id, each once by literal
 * reference.
 *
 * @param patientOfRecord - What is known of the record's patient; `None`
 *   when none of its identity matches is to be told apart by its patient
 */
const gradeIdentityMatches = (
  { record, searchResult, serverRecordUnderDerivedId }: Found,
  patientOfRecord: Option.Option<PatientOfQuery>
): readonly ResourceMatch.GradedMatch[] =>
  gradeExactMatches({
    query: MatchQuery.fromResource(IncomingResource.resourceOf(record)),
    exactMatches: dedupeInOrderBy(
      [
        ...ResourceMatch.resourcesFoundExactlyByIdentifierOf(searchResult),
        ...Option.toArray(serverRecordUnderDerivedId),
      ],
      literalReferenceOf
    ),
    patientOfQuery: patientOfRecord,
  })

/**
 * `record` beside what was found for it: its `searchResult`, the server
 * record under its derived id, its id if saved as new, and its identity
 * matches, graded knowing nothing of its patient
 * ({@link gradeIdentityMatches}). That id is its
 * provisional id (`IncomingRecord.provisionalIdOf`) unless a server record
 * sits under it (`serverRecordUnderDerivedId`). A record is never saved as
 * new under an id a server record holds; it draws a fresh id instead.
 *
 * @param mintId - Draws one id each time it is called; `ProvisionalId.randomResourceId`
 *   outside tests. Called once when a server record sits under the
 *   provisional id, and not otherwise.
 */
const make = (mintId: () => string, found: Found): Type =>
  new RecordWithCandidates({
    record: found.record,
    searchResult: found.searchResult,
    serverRecordUnderDerivedId: found.serverRecordUnderDerivedId,
    idIfSavedAsNew: Option.match(found.serverRecordUnderDerivedId, {
      onNone: () => IncomingRecord.provisionalIdOf(found.record).id,
      onSome: () => mintId(),
    }),
    gradedIdentityMatches: gradeIdentityMatches(found, Option.none()),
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

/** The record's identity matches (`Parts`' `gradedIdentityMatches`), without what each is a match on. */
const identityMatchesOf = (
  recordWithCandidates: Pick<Parts, 'gradedIdentityMatches'>
): readonly FhirResourceWithId[] =>
  recordWithCandidates.gradedIdentityMatches.map(({ resource }) => resource)

/**
 * What `identityMatch` is a match of the record on, when it is one of the
 * record's identity matches.
 */
const identityMatchBasisOf = (
  recordWithCandidates: Pick<Parts, 'gradedIdentityMatches'>,
  identityMatch: FhirResourceWithId
): Option.Option<MatchBasis.Type> =>
  Arr.findFirst(recordWithCandidates.gradedIdentityMatches, ({ resource }) =>
    sameStoredResource(resource, identityMatch)
  ).pipe(Option.map(({ basis }) => basis))

/**
 * Whether `identityMatch` is an identity match of the record that is a
 * record of another patient than it: its basis
 * ({@link identityMatchBasisOf}) is
 * `IdentifierSharedByRecordsOfDifferentPatients`.
 */
const isIdentityMatchOfAnotherPatient = (
  recordWithCandidates: Pick<Parts, 'gradedIdentityMatches'>,
  identityMatch: FhirResourceWithId
): boolean =>
  identityMatchBasisOf(recordWithCandidates, identityMatch).pipe(
    Option.exists(MatchBasis.$is('IdentifierSharedByRecordsOfDifferentPatients'))
  )

/** The record's only identity match, when it is graded `certain`. */
const certainIdentityMatchOf = (
  recordWithCandidates: Pick<Parts, 'gradedIdentityMatches'>
): Option.Option<FhirResourceWithId> =>
  onlyElement(recordWithCandidates.gradedIdentityMatches).pipe(
    Option.filter((identityMatch) => ResourceMatch.gradeOf(identityMatch) === 'certain'),
    Option.map(({ resource }) => resource)
  )

/**
 * Every server record matched to the record, each with what it is a match
 * on: its identity matches, then its fuzzy matches on the basis the search
 * gave them, best grade first.
 */
const gradedMatchesOf = (
  recordWithCandidates: Pick<Parts, 'gradedIdentityMatches' | 'searchResult'>
): readonly ResourceMatch.GradedMatch[] => [
  ...recordWithCandidates.gradedIdentityMatches,
  ...ResourceMatch.fuzzyMatchesOf(recordWithCandidates.searchResult),
]

/**
 * `recordWithCandidates` with its identity matches graded knowing
 * `patientOfRecord`, what is known of its patient
 * ({@link gradeIdentityMatches}).
 */
const withIdentityMatchesGraded = (
  recordWithCandidates: Type,
  patientOfRecord: Option.Option<PatientOfQuery>
): Type =>
  new RecordWithCandidates({
    record: recordWithCandidates.record,
    searchResult: recordWithCandidates.searchResult,
    serverRecordUnderDerivedId: recordWithCandidates.serverRecordUnderDerivedId,
    idIfSavedAsNew: recordWithCandidates.idIfSavedAsNew,
    gradedIdentityMatches: gradeIdentityMatches(recordWithCandidates, patientOfRecord),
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
    .filter((fuzzyMatch) =>
      MatchGrade.mayNotNeedAdditionalReview(ResourceMatch.gradeOf(fuzzyMatch))
    )
    .map(({ resource }) => resource)

export {
  certainIdentityMatchOf,
  gradedMatchesOf,
  identityMatchBasisOf,
  identityMatchesOf,
  isIdentityMatchOfAnotherPatient,
  make,
  nothingFound,
  probableFuzzyMatchesOf,
  resourcesFoundExactlyByIdentifier,
  withIdentityMatchesGraded,
}
export type { Parts, Type }
