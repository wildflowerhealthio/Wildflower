/**
 * What an exact match is a match on: the basis each stored resource that
 * answers to an identifier of a query takes, by carrying it or by sitting
 * under the id derived from it. Every fact its grade is read off is found
 * here: how many answer, what their names agree on, and what tells two such
 * records apart.
 *
 * @packageDocumentation
 */
import { Array, Option, pipe } from 'effect'

import { type FhirResourceWithId, sameStoredResource } from '../resources/fhir-resource-with-id.ts'
import * as MatchBasis from './match-basis.ts'
import * as MatchGrade from './match-grade.ts'
import type * as MatchQuery from './match-query.ts'
import { nameAgreementBetween } from './name-matching-rules.ts'
import { areRecordsOfDifferentPatients } from './records-of-different-patients.ts'
import * as ResourceMatch from './resource-match.ts'

type GradedMatch = ResourceMatch.GradedMatch

/** Whether `query` carries its resource, and it and `stored` are Patients born on different days (`MatchGrade.arePatientsBornOnDifferentDays`). */
const isBornAnotherDayThan = (query: MatchQuery.Type, stored: FhirResourceWithId): boolean =>
  Option.exists(query.resource, (queryResource) =>
    MatchGrade.arePatientsBornOnDifferentDays(queryResource, stored)
  )

/**
 * Whether `query` carries its resource, the caller gave the stored Patients
 * matched to that resource's patient, and `stored` is a record of another
 * patient than it (`areRecordsOfDifferentPatients`).
 */
const isOfAnotherPatientThan = (
  query: MatchQuery.Type,
  stored: FhirResourceWithId,
  storedPatientsMatchedToPatientOfQuery: Option.Option<readonly GradedMatch[]>
): boolean =>
  Option.zipWith(
    query.resource,
    storedPatientsMatchedToPatientOfQuery,
    (queryResource, matchedStoredPatients) =>
      areRecordsOfDifferentPatients(matchedStoredPatients, queryResource, stored)
  ).pipe(Option.getOrElse(() => false))

/**
 * What tells `stored`, a stored resource that answers to an identifier of
 * `query`, apart from `query`'s resource, the first of these that holds:
 * their birth dates ({@link isBornAnotherDayThan}), or their patients
 * ({@link isOfAnotherPatientThan}); `None` when neither does.
 */
const whatTellsApart = (
  query: MatchQuery.Type,
  stored: FhirResourceWithId,
  storedPatientsMatchedToPatientOfQuery: Option.Option<readonly GradedMatch[]>
): Option.Option<MatchBasis.ToldApartBy> => {
  if (isBornAnotherDayThan(query, stored)) return Option.some('birth date')
  if (isOfAnotherPatientThan(query, stored, storedPatientsMatchedToPatientOfQuery))
    return Option.some('patient')
  return Option.none()
}

/**
 * Every stored resource that answers to an identifier of `query`, each
 * once, with what it is a match of it on (`MatchBasis.ByIdentifier`):
 * `exactMatches`, those carrying one of its identifiers, in the order
 * given; then `storedUnderDerivedId`, the one under the id derived from its
 * identifier (`localResourceId`), when it is none of those
 * (`sameStoredResource`).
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
 * `MatchBasis.gradeOf`'s to say, so a rule that lowers an exact match's
 * grade is a fact found here and a line there, never a caller's.
 */
const gradeExactMatches = ({
  query,
  exactMatches,
  storedUnderDerivedId,
  storedPatientsMatchedToPatientOfQuery,
}: {
  readonly query: MatchQuery.Type
  readonly exactMatches: readonly FhirResourceWithId[]
  readonly storedUnderDerivedId: Option.Option<FhirResourceWithId>
  readonly storedPatientsMatchedToPatientOfQuery: Option.Option<readonly GradedMatch[]>
}): readonly GradedMatch[] => {
  const carrying = Array.dedupeWith(exactMatches, sameStoredResource)
  const underDerivedIdOnly = Option.toArray(storedUnderDerivedId).filter(
    (stored) => !Array.containsWith(sameStoredResource)(carrying, stored)
  )
  const recordsWithIdentifier = carrying.length + underDerivedIdOnly.length
  const gradedAs =
    (held: MatchBasis.IdentifierHeld) =>
    (stored: FhirResourceWithId): GradedMatch => ({
      resource: stored,
      basis: MatchBasis.ByIdentifier({
        held,
        recordsWithIdentifier,
        nameAgreement: Option.flatMap(query.resource, (queryResource) =>
          nameAgreementBetween(queryResource, stored)
        ),
        toldApartBy: whatTellsApart(query, stored, storedPatientsMatchedToPatientOfQuery),
      }),
    })
  return [
    ...carrying.map(gradedAs('carried')),
    ...underDerivedIdOnly.map(gradedAs('under derived id')),
  ]
}

/**
 * Every stored resource found for `query`, each once (`sameStoredResource`),
 * best grade first (`MatchGrade.bestFirst`): those that answer to an
 * identifier of it ({@link gradeExactMatches}), then those `searchResult`
 * found by name only, on the basis the search gave them. A stored resource
 * that is both, one under the derived id that the search also found by
 * name, is held on what it is a match by identifier on.
 *
 * @param searchResult - What `ResourceMatch.search` found for `query`
 * @param storedUnderDerivedId - As {@link gradeExactMatches} takes it
 * @param storedPatientsMatchedToPatientOfQuery - As
 *   {@link gradeExactMatches} takes it
 */
const gradeMatchesFound = ({
  query,
  searchResult,
  storedUnderDerivedId,
  storedPatientsMatchedToPatientOfQuery,
}: {
  readonly query: MatchQuery.Type
  readonly searchResult: ResourceMatch.SearchResult
  readonly storedUnderDerivedId: Option.Option<FhirResourceWithId>
  readonly storedPatientsMatchedToPatientOfQuery: Option.Option<readonly GradedMatch[]>
}): readonly GradedMatch[] =>
  pipe(
    [
      ...gradeExactMatches({
        query,
        exactMatches: ResourceMatch.resourcesFoundExactlyByIdentifierOf(searchResult),
        storedUnderDerivedId,
        storedPatientsMatchedToPatientOfQuery,
      }),
      ...ResourceMatch.fuzzyMatchesOf(searchResult),
    ],
    Array.dedupeWith((kept, later) => sameStoredResource(kept.resource, later.resource)),
    Array.sortWith(ResourceMatch.gradeOf, MatchGrade.bestFirst)
  )

export { gradeExactMatches, gradeMatchesFound }
