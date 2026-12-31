/**
 * Grading candidates: the stored resources found for a query, each made a
 * match (`ResourceMatch.Type`) by giving it its basis, which its grade is
 * read off. A candidate by identifier answers to an identifier of the
 * query, by carrying it or by sitting under the id derived from it. Every
 * fact its grade is read off is found here: how many answer, what their
 * names agree on, what says two such records are different entities, and
 * how sure it is that their patients are one.
 *
 * @packageDocumentation
 */
import { Array, Option, pipe } from 'effect'

import { type FhirResourceWithId, sameStoredResource } from '../resources/fhir-resource-with-id.ts'
import type { FhirResource } from '../resources/fhir-resource.ts'
import * as EvidenceOfDifferentEntities from './evidence-of-different-entities.ts'
import * as HumanNameMatching from './human-name-matching.ts'
import * as MatchBasis from './match-basis.ts'
import * as MatchGrade from './match-grade.ts'
import type * as MatchQuery from './match-query.ts'
import * as PatientOfQuery from './patient-of-query.ts'
import {
  gradeOfPatientMatchBetween,
  patientReferencesOfRecordsDifferAsWritten,
} from './records-of-different-patients.ts'
import * as ResourceMatch from './resource-match.ts'

/**
 * What says `stored`, a stored resource that answers to an identifier of
 * `query`, and `queryResource` are different entities, the first of these
 * that holds:
 *
 * - what the two say of themselves
 *   (`EvidenceOfDifferentEntities.betweenResources`): `BornOnDifferentDays`
 *   for two Patients born on different days;
 * - `OfDifferentPatients`: the caller gave the stored Patients matched to
 *   the patient `queryResource` names (`PatientOfQuery.MatchedTo`),
 *   `stored` names none of them (`gradeOfPatientMatch` is `None`), and the
 *   two name their patients differently as written
 *   (`patientReferencesOfRecordsDifferAsWritten`). Never for a
 *   `patientOfQuery` that is `NotCompared` or `OneOfSeveral`: neither
 *   says which stored Patients the query's patient is.
 *
 * `None` when neither holds. A `gradeOfPatientMatch` is no evidence
 * here: a basis reads it itself (`MatchBasis.evidenceOfDifferentEntitiesOf`).
 */
const evidenceOfDifferentEntitiesBetween = ({
  queryResource,
  stored,
  patientOfQuery,
  gradeOfPatientMatch,
}: {
  readonly queryResource: FhirResource
  readonly stored: FhirResourceWithId
  readonly patientOfQuery: PatientOfQuery.Type
  readonly gradeOfPatientMatch: Option.Option<MatchGrade.Type>
}): Option.Option<EvidenceOfDifferentEntities.Type> => {
  const namesAnUnmatchedPatientDifferently = PatientOfQuery.$match(patientOfQuery, {
    NotCompared: () => false,
    MatchedTo: () =>
      Option.isNone(gradeOfPatientMatch) &&
      patientReferencesOfRecordsDifferAsWritten(queryResource, stored),
    OneOfSeveral: () => false,
  })
  return EvidenceOfDifferentEntities.betweenResources(queryResource, stored).pipe(
    Option.orElse(() =>
      namesAnUnmatchedPatientDifferently
        ? Option.some(EvidenceOfDifferentEntities.OfDifferentPatients())
        : Option.none()
    )
  )
}

/**
 * How sure it is that the patient of `stored` is the patient
 * `queryResource` names, knowing `patientOfQuery`:
 *
 * - `NotCompared`: `None`, nothing is said of the two patients;
 * - `MatchedTo`: the grade of the match between them
 *   (`gradeOfPatientMatchBetween`), `None` when `stored` names none of the
 *   stored Patients matched;
 * - `OneOfSeveral`: `possible`, since which patient the query names is not
 *   known, whatever patient `stored` names and however it names them.
 */
const gradeOfPatientMatchKnowing = (
  patientOfQuery: PatientOfQuery.Type,
  queryResource: FhirResource,
  stored: FhirResourceWithId
): Option.Option<MatchGrade.Type> =>
  PatientOfQuery.$match(patientOfQuery, {
    NotCompared: () => Option.none(),
    MatchedTo: ({ storedPatients }) =>
      gradeOfPatientMatchBetween(queryResource, storedPatients, stored),
    OneOfSeveral: () => Option.some<MatchGrade.Type>('possible'),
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
 * @param patientOfQuery - What the caller knows of the patient `query`'s
 *   resource names, by which each match's patient is compared with the
 *   query's ({@link gradeOfPatientMatchKnowing})
 *
 * @remarks
 * Each basis holds how many stored resources answer, what the names of this
 * one agree with the query's resource on (`HumanNameMatching.agreementBetween`),
 * what says the two are different entities
 * ({@link evidenceOfDifferentEntitiesBetween}), and the grade of the match
 * between their patients ({@link gradeOfPatientMatchKnowing}). A query with no
 * resource has none of the three. The grade those give is
 * `MatchBasis.gradeOf`'s to say, so a rule that lowers the grade of a
 * match by identifier is a fact found here and a line there, never a
 * caller's.
 */
const gradeCandidatesByIdentifier = ({
  query,
  candidatesCarryingIdentifier,
  storedUnderDerivedId,
  patientOfQuery,
}: {
  readonly query: MatchQuery.Type
  readonly candidatesCarryingIdentifier: readonly FhirResourceWithId[]
  readonly storedUnderDerivedId: Option.Option<FhirResourceWithId>
  readonly patientOfQuery: PatientOfQuery.Type
}): readonly ResourceMatch.Type[] => {
  const carrying = Array.dedupeWith(candidatesCarryingIdentifier, sameStoredResource)
  const answering = Array.dedupeWith(
    [...carrying, ...Option.toArray(storedUnderDerivedId)],
    sameStoredResource
  )
  return answering.map((stored) => {
    const gradeOfPatientMatch = Option.flatMap(query.resource, (queryResource) =>
      gradeOfPatientMatchKnowing(patientOfQuery, queryResource, stored)
    )
    return {
      resource: stored,
      basis: MatchBasis.ByIdentifier({
        recordsWithIdentifier: answering.length,
        nameAgreement: Option.flatMap(query.resource, (queryResource) =>
          HumanNameMatching.agreementBetween(queryResource, stored)
        ),
        evidenceOfDifferentEntities: Option.flatMap(query.resource, (queryResource) =>
          evidenceOfDifferentEntitiesBetween({
            queryResource,
            stored,
            patientOfQuery,
            gradeOfPatientMatch,
          })
        ),
        gradeOfPatientMatch,
      }),
    }
  })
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
 * @param patientOfQuery - As {@link gradeCandidatesByIdentifier} takes it
 */
const gradeCandidates = ({
  query,
  searchResult,
  storedUnderDerivedId,
  patientOfQuery,
}: {
  readonly query: MatchQuery.Type
  readonly searchResult: ResourceMatch.SearchResult
  readonly storedUnderDerivedId: Option.Option<FhirResourceWithId>
  readonly patientOfQuery: PatientOfQuery.Type
}): readonly ResourceMatch.Type[] =>
  pipe(
    [
      ...gradeCandidatesByIdentifier({
        query,
        candidatesCarryingIdentifier:
          ResourceMatch.resourcesFoundExactlyByIdentifierOf(searchResult),
        storedUnderDerivedId,
        patientOfQuery,
      }),
      ...ResourceMatch.fuzzyMatchesOf(searchResult),
    ],
    Array.dedupeWith((kept, later) => sameStoredResource(kept.resource, later.resource)),
    Array.sortWith(ResourceMatch.gradeOf, MatchGrade.bestFirst)
  )

/**
 * SKETCH (#1470). Two of a list of items whose resources are a match of each
 * other, and the basis they are one on: the same read from either side. Its
 * grade is `MatchBasis.gradeOf`'s to say.
 */
interface MatchingPair<T> {
  readonly pair: readonly [T, T]
  readonly basis: MatchBasis.Type
}

/**
 * SKETCH (#1470). Each two of `items` whose resources match, once: the
 * resources of one batch compared with each other as each is with the
 * store's. In the order of `items`, an item with no match in no pair.
 *
 * Two resources of a type matched by name
 * (`HumanNameMatching.isMatchedResourceType`) match when:
 *
 * - they share a qualified identifier (`MatchBasis.ByIdentifier`), with what
 *   their names agree on, what says they are different entities
 *   (`EvidenceOfDifferentEntities.betweenResources`), no patient compared,
 *   and `recordsWithIdentifier` 1. Every qualified identifier counts alike,
 *   a health card number among them;
 * - else their names agree by the type's rule (`MatchBasis.ByNameOnly`). A
 *   rule can read one way only, so it is asked both ways and the most
 *   agreement stands.
 *
 * No other type is compared.
 *
 * @param resourceOf - An item's resource. The items themselves come back in
 *   the pairs, so a caller looks nothing up and needs no ids
 *
 * @remarks
 * Items are looked up by identifier and by name comparison key
 * (`HumanNameMatching.nameComparisonKeysOf`), so only those that share one
 * are compared.
 */
declare const matchingPairsAmong: <T>(
  items: readonly T[],
  resourceOf: (item: T) => FhirResource
) => readonly MatchingPair<T>[]

export { gradeCandidatesByIdentifier, gradeCandidates, matchingPairsAmong }
export type { MatchingPair }
