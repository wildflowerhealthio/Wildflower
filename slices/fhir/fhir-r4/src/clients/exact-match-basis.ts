/**
 * What an exact match is a match on: the basis each stored resource carrying
 * an identifier of a query takes, by every rule that tells two such records
 * apart, in the one order they are tried.
 *
 * @packageDocumentation
 */
import { Option } from 'effect'

import type { FhirResourceWithId } from '../resources/fhir-resource-with-id.ts'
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

/**
 * What `exactMatch`, a stored resource carrying an identifier of `query`,
 * is a match of it on, the first of these that holds:
 *
 * - `IdentifierSharedByPatientsBornOnDifferentDays` (`possible`) for a
 *   Patient born another day than the query's ({@link isBornAnotherDayThan}).
 * - `IdentifierSharedByRecordsOfDifferentPatients` (`possible`) for a record
 *   of another patient than the query's resource ({@link isOfAnotherPatientThan}).
 * - `IdentifierCarriedBySeveralRecords` (`probable`) when other stored
 *   resources carry the query's identifiers too.
 * - `IdentifierCarriedByOneRecord` (`certain`).
 */
const exactMatchBasisOf = ({
  query,
  exactMatch,
  isOnlyExactMatch,
  patientOfQuery,
}: {
  readonly query: MatchQuery.Type
  readonly exactMatch: FhirResourceWithId
  readonly isOnlyExactMatch: boolean
  readonly patientOfQuery: Option.Option<PatientOfQuery>
}): MatchBasis.Type => {
  if (isBornAnotherDayThan(query, exactMatch)) {
    return MatchBasis.IdentifierSharedByPatientsBornOnDifferentDays()
  }
  if (isOfAnotherPatientThan(query, exactMatch, patientOfQuery)) {
    return MatchBasis.IdentifierSharedByRecordsOfDifferentPatients()
  }
  return isOnlyExactMatch
    ? MatchBasis.IdentifierCarriedByOneRecord()
    : MatchBasis.IdentifierCarriedBySeveralRecords()
}

/**
 * Each of `exactMatches`, the stored resources carrying an identifier of
 * `query`, with what it is a match of it on ({@link exactMatchBasisOf}), in
 * the order given.
 *
 * @param patientOfQuery - What is known of the patient `query`'s resource
 *   names, by which a record of another patient is told apart; `None` when
 *   no match of `query` is to be told apart by its patient
 */
const gradeExactMatches = ({
  query,
  exactMatches,
  patientOfQuery,
}: {
  readonly query: MatchQuery.Type
  readonly exactMatches: readonly FhirResourceWithId[]
  readonly patientOfQuery: Option.Option<PatientOfQuery>
}): readonly GradedMatch[] =>
  exactMatches.map((exactMatch) => ({
    resource: exactMatch,
    basis: exactMatchBasisOf({
      query,
      exactMatch,
      isOnlyExactMatch: exactMatches.length === 1,
      patientOfQuery,
    }),
  }))

export { gradeExactMatches }
