/**
 * What an exact match is a match on: the basis each stored resource that
 * answers to an identifier of a query takes, by carrying it or by sitting
 * under the id derived from it, by every rule that tells two such records
 * apart, in the one order they are tried.
 *
 * @packageDocumentation
 */
import { Array, Option } from 'effect'

import { type FhirResourceWithId, sameStoredResource } from '../resources/fhir-resource-with-id.ts'
import * as MatchBasis from './match-basis.ts'
import * as MatchGrade from './match-grade.ts'
import type * as MatchQuery from './match-query.ts'
import {
  areRecordsOfDifferentPatients,
  type PatientOfQuery,
} from './records-of-different-patients.ts'
import type { GradedMatch } from './resource-match.ts'

/** Whether `query` carries its resource, and it and `stored` are Patients born on different days (`MatchGrade.arePatientsBornOnDifferentDays`). */
const isBornAnotherDayThan = (query: MatchQuery.Type, stored: FhirResourceWithId): boolean =>
  Option.exists(query.resource, (queryResource) =>
    MatchGrade.arePatientsBornOnDifferentDays(queryResource, stored)
  )

/**
 * Whether `query` carries its resource, something is known of that
 * resource's patient, and `stored` is a record of another patient than it
 * (`areRecordsOfDifferentPatients`).
 */
const isOfAnotherPatientThan = (
  query: MatchQuery.Type,
  stored: FhirResourceWithId,
  patientOfQuery: Option.Option<PatientOfQuery>
): boolean =>
  Option.zipWith(query.resource, patientOfQuery, (queryResource, knownOfPatient) =>
    areRecordsOfDifferentPatients(knownOfPatient, queryResource, stored)
  ).pipe(Option.getOrElse(() => false))

/** How a stored resource answers to a query's identifiers: by carrying one, or by sitting under the id derived from one. */
type HowFound = 'carries identifier' | 'stored under derived id'

/**
 * What `stored`, a stored resource that answers to an identifier of
 * `query`, is a match of it on, the first of these that holds:
 *
 * - `IdentifierSharedByPatientsBornOnDifferentDays` (`possible`) for a
 *   Patient born another day than the query's ({@link isBornAnotherDayThan}).
 * - `IdentifierSharedByRecordsOfDifferentPatients` (`possible`) for a record
 *   of another patient than the query's resource ({@link isOfAnotherPatientThan}).
 * - When other stored resources answer to the query's identifiers too
 *   (`probable`): `IdentifierCarriedBySeveralRecords` for one that carries
 *   an identifier, `StoredUnderIdDerivedFromIdentifierAmongSeveralRecords`
 *   for the one under the derived id.
 * - Else (`certain`): `IdentifierCarriedByOneRecord`, or
 *   `StoredUnderIdDerivedFromIdentifier`.
 */
const exactMatchBasisOf = ({
  query,
  stored,
  howFound,
  isOnlyOne,
  patientOfQuery,
}: {
  readonly query: MatchQuery.Type
  readonly stored: FhirResourceWithId
  readonly howFound: HowFound
  readonly isOnlyOne: boolean
  readonly patientOfQuery: Option.Option<PatientOfQuery>
}): MatchBasis.Type => {
  if (isBornAnotherDayThan(query, stored)) {
    return MatchBasis.IdentifierSharedByPatientsBornOnDifferentDays()
  }
  if (isOfAnotherPatientThan(query, stored, patientOfQuery)) {
    return MatchBasis.IdentifierSharedByRecordsOfDifferentPatients()
  }
  if (howFound === 'carries identifier') {
    return isOnlyOne
      ? MatchBasis.IdentifierCarriedByOneRecord()
      : MatchBasis.IdentifierCarriedBySeveralRecords()
  }
  return isOnlyOne
    ? MatchBasis.StoredUnderIdDerivedFromIdentifier()
    : MatchBasis.StoredUnderIdDerivedFromIdentifierAmongSeveralRecords()
}

/**
 * Every stored resource that answers to an identifier of `query`, each
 * once, with what it is a match of it on ({@link exactMatchBasisOf}):
 * `exactMatches`, those carrying one of its identifiers, in the order
 * given; then `storedUnderDerivedId`, the one under the id derived from its
 * identifier (`localResourceId`), when it is none of those
 * (`sameStoredResource`).
 *
 * @param storedUnderDerivedId - `None` when the caller read nothing under
 *   a derived id, or nothing is stored there
 * @param patientOfQuery - What is known of the patient `query`'s resource
 *   names, by which a record of another patient is told apart; `None` when
 *   no match of `query` is to be told apart by its patient
 */
const gradeExactMatches = ({
  query,
  exactMatches,
  storedUnderDerivedId,
  patientOfQuery,
}: {
  readonly query: MatchQuery.Type
  readonly exactMatches: readonly FhirResourceWithId[]
  readonly storedUnderDerivedId: Option.Option<FhirResourceWithId>
  readonly patientOfQuery: Option.Option<PatientOfQuery>
}): readonly GradedMatch[] => {
  const carrying = Array.dedupeWith(exactMatches, sameStoredResource)
  const underDerivedIdOnly = Option.toArray(storedUnderDerivedId).filter(
    (stored) => !Array.containsWith(sameStoredResource)(carrying, stored)
  )
  const isOnlyOne = carrying.length + underDerivedIdOnly.length === 1
  const gradedAs =
    (howFound: HowFound) =>
    (stored: FhirResourceWithId): GradedMatch => ({
      resource: stored,
      basis: exactMatchBasisOf({ query, stored, howFound, isOnlyOne, patientOfQuery }),
    })
  return [
    ...carrying.map(gradedAs('carries identifier')),
    ...underDerivedIdOnly.map(gradedAs('stored under derived id')),
  ]
}

export { gradeExactMatches }
