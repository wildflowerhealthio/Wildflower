/**
 * Grading candidates: the stored resources found for a query, each made a
 * match (`ResourceMatch.Type`) by giving it its basis, which its grade is
 * read off. A candidate by identifier answers to an identifier of the
 * query, by carrying it or by sitting under the id derived from it. Every
 * fact its grade is read off is found here: how many answer, what their
 * names agree on, and what tells two such records apart.
 *
 * @packageDocumentation
 */
import { Array, Option, pipe } from 'effect'

import { type FhirResourceWithId, sameStoredResource } from '../resources/fhir-resource-with-id.ts'
import type { FhirResource } from '../resources/fhir-resource.ts'
import * as MatchBasis from './match-basis.ts'
import * as MatchGrade from './match-grade.ts'
import type * as MatchQuery from './match-query.ts'
import { nameAgreementBetween } from './name-matching-rules.ts'
import { areRecordsOfDifferentPatients } from './records-of-different-patients.ts'
import * as ResourceMatch from './resource-match.ts'

/**
 * Whether `first` and `second` are two Patients born on different days: both
 * state a birth date, and the two differ. One that states none is born on
 * no day known to differ.
 */
const arePatientsBornOnDifferentDays = (first: FhirResource, second: FhirResource): boolean =>
  first.resourceType === 'Patient' &&
  second.resourceType === 'Patient' &&
  first.birthDate !== null &&
  second.birthDate !== null &&
  first.birthDate !== second.birthDate

/**
 * What tells `stored`, a stored resource that answers to an identifier of
 * `query`, apart from `query`'s resource, the first of these that holds:
 *
 * - `birth date`: the two are Patients born on different days
 *   ({@link arePatientsBornOnDifferentDays});
 * - `patient`: the caller gave the stored Patients matched to the patient
 *   `query`'s resource names, and by them `stored` is a record of another
 *   patient (`areRecordsOfDifferentPatients`).
 *
 * `None` when neither holds, and when `query` carries no resource to tell
 * apart from.
 */
const whatTellsApart = (
  query: MatchQuery.Type,
  stored: FhirResourceWithId,
  storedPatientsMatchedToPatientOfQuery: Option.Option<readonly ResourceMatch.Type[]>
): Option.Option<MatchBasis.ToldApartBy> =>
  Option.flatMap(query.resource, (queryResource) => {
    if (arePatientsBornOnDifferentDays(queryResource, stored)) return Option.some('birth date')

    const isRecordOfAnotherPatient = Option.exists(
      storedPatientsMatchedToPatientOfQuery,
      (matchedStoredPatients) =>
        areRecordsOfDifferentPatients(queryResource, matchedStoredPatients, stored)
    )
    if (isRecordOfAnotherPatient) return Option.some('patient')

    return Option.none()
  })

/**
 * The matches of `query` by identifier: every stored resource that answers
 * to an identifier of it, each once, with what it is a match of it on
 * (`MatchBasis.ByIdentifier`). They are `candidatesCarryingIdentifier`,
 * those carrying one of its identifiers, in the order given; then
 * `storedUnderDerivedId`, the one under the id derived from its identifier
 * (`localResourceId`), when it is none of those (`sameStoredResource`).
 *
 * @param storedUnderDerivedId - `None` when the caller read nothing under
 *   a derived id, or nothing is stored there
 * @param storedPatientsMatchedToPatientOfQuery - The stored Patients
 *   matched to the patient `query`'s resource names, each on its basis, by
 *   which a record of another patient is told apart; `None` when no match
 *   of `query` is to be told apart by its patient
 *
 * @remarks
 * Each basis holds how many stored resources answer, what the names of this
 * one agree with the query's resource on (`nameAgreementBetween`), and what
 * tells the two apart ({@link whatTellsApart}). The grade those give is
 * `MatchBasis.gradeOf`'s to say, so a rule that lowers the grade of a
 * match by identifier is a fact found here and a line there, never a
 * caller's.
 */
const gradeCandidatesByIdentifier = ({
  query,
  candidatesCarryingIdentifier,
  storedUnderDerivedId,
  storedPatientsMatchedToPatientOfQuery,
}: {
  readonly query: MatchQuery.Type
  readonly candidatesCarryingIdentifier: readonly FhirResourceWithId[]
  readonly storedUnderDerivedId: Option.Option<FhirResourceWithId>
  readonly storedPatientsMatchedToPatientOfQuery: Option.Option<readonly ResourceMatch.Type[]>
}): readonly ResourceMatch.Type[] => {
  const carrying = Array.dedupeWith(candidatesCarryingIdentifier, sameStoredResource)
  const answering = Array.dedupeWith(
    [...carrying, ...Option.toArray(storedUnderDerivedId)],
    sameStoredResource
  )
  return answering.map((stored) => ({
    resource: stored,
    basis: MatchBasis.ByIdentifier({
      recordsWithIdentifier: answering.length,
      nameAgreement: Option.flatMap(query.resource, (queryResource) =>
        nameAgreementBetween(queryResource, stored)
      ),
      toldApartBy: whatTellsApart(query, stored, storedPatientsMatchedToPatientOfQuery),
    }),
  }))
}

/**
 * The matches of `query`: every stored resource found for it, each once
 * (`sameStoredResource`), best grade first (`MatchGrade.bestFirst`). They
 * are those that answer to an identifier of it
 * ({@link gradeCandidatesByIdentifier}), then those `searchResult` found by
 * name only, on the basis the search gave them. A stored resource
 * that is both, one under the derived id that the search also found by
 * name, is held on what it is a match by identifier on.
 *
 * @param searchResult - What `ResourceMatch.search` found for `query`
 * @param storedUnderDerivedId - As {@link gradeCandidatesByIdentifier}
 *   takes it
 * @param storedPatientsMatchedToPatientOfQuery - As
 *   {@link gradeCandidatesByIdentifier} takes it
 */
const gradeCandidates = ({
  query,
  searchResult,
  storedUnderDerivedId,
  storedPatientsMatchedToPatientOfQuery,
}: {
  readonly query: MatchQuery.Type
  readonly searchResult: ResourceMatch.SearchResult
  readonly storedUnderDerivedId: Option.Option<FhirResourceWithId>
  readonly storedPatientsMatchedToPatientOfQuery: Option.Option<readonly ResourceMatch.Type[]>
}): readonly ResourceMatch.Type[] =>
  pipe(
    [
      ...gradeCandidatesByIdentifier({
        query,
        candidatesCarryingIdentifier:
          ResourceMatch.resourcesFoundExactlyByIdentifierOf(searchResult),
        storedUnderDerivedId,
        storedPatientsMatchedToPatientOfQuery,
      }),
      ...ResourceMatch.fuzzyMatchesOf(searchResult),
    ],
    Array.dedupeWith((kept, later) => sameStoredResource(kept.resource, later.resource)),
    Array.sortWith(ResourceMatch.gradeOf, MatchGrade.bestFirst)
  )

export { gradeCandidatesByIdentifier, gradeCandidates }
