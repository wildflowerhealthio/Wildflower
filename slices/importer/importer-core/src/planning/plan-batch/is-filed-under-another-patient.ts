/**
 * Is filed under another patient: whether a server record that shares an
 * identifier with an incoming record is another patient's. Sources reuse
 * numbers.
 *
 * @packageDocumentation
 */
import { MatchGrade, MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  type FhirResourceWithId,
  literalReferenceOf,
  LogicalReference,
  namesPatient,
  patientFieldOf,
  patientReferenceOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'

import { type Difference, RecordWithCandidates } from '../../domain/index.ts'

/**
 * Whether `existingPatientReference`, the reference a server record names
 * its patient by, names `serverPatient`: by its literal when it has one,
 * else by an identifier `serverPatient` carries.
 */
const namesServerPatient = (
  existingPatientReference: ReferenceType,
  serverPatient: FhirResourceWithId
): boolean => {
  if (existingPatientReference.reference !== null) {
    return existingPatientReference.reference === literalReferenceOf(serverPatient)
  }
  return Option.exists(
    LogicalReference.tryFromReference(existingPatientReference),
    (logicalReference) =>
      MatchQuery.qualifiedIdentifiersOf(serverPatient).some((identifier) =>
        LogicalReference.equivalence(
          logicalReference,
          LogicalReference.make(serverPatient.resourceType, identifier)
        )
      )
  )
}

/**
 * Whether `incomingResource` and `existing` name different patients, going
 * by the two references alone: both name one (`namesPatient`), and the field
 * they do it in is one of `differencesFromExisting`.
 */
const nameDifferentPatientsAsWritten = (
  incomingResource: FhirResource,
  existing: FhirResource,
  differencesFromExisting: readonly Difference.Type[]
): boolean =>
  [incomingResource, existing].every(namesPatient) &&
  Option.exists(patientFieldOf(incomingResource), (patientField) =>
    differencesFromExisting.some(({ field }) => field === patientField)
  )

/**
 * Whether `existing`, a server record that shares an identifier with
 * `incomingResource`, is filed under another patient than it.
 *
 * When the import holds the Patient `incomingResource` names, the server
 * records matched to that Patient decide
 * (`RecordWithCandidates.gradedMatchesOf`):
 *
 * - `existing` names one of them: another patient when that match is graded
 *   `possible`, the same when it is `certain` or `probable`
 *   (`MatchGrade.mayNotNeedAdditionalReview`). A twin, born the same day with
 *   the same family name, is a `possible` match, and so is a Patient under
 *   the same number born another day.
 * - `existing` names its patient by a literal that is none of theirs, and
 *   not one the import writes that Patient under: another patient.
 *
 * Otherwise the two references are compared as written
 * ({@link nameDifferentPatientsAsWritten}): the import holds no such
 * Patient, or `existing` names its patient by an identifier none of the
 * matches carries, or by a literal the import writes that Patient under.
 *
 * @param incomingResource - The incoming record's resource
 * @param patientNamedByIncoming - The Patient of the import
 *   `incomingResource` names as its patient, beside what the server holds of
 *   it; `None` when the import holds none
 * @param existing - The server record, with what has accumulated into it
 *   applied, so a patient an earlier record of the import gives it counts
 * @param differencesFromExisting - The differences of `incomingResource`
 *   from `existing`
 */
const isFiledUnderAnotherPatient = ({
  incomingResource,
  patientNamedByIncoming,
  existing,
  differencesFromExisting,
}: {
  readonly incomingResource: FhirResource
  readonly patientNamedByIncoming: Option.Option<RecordWithCandidates.Type>
  readonly existing: FhirResource
  readonly differencesFromExisting: readonly Difference.Type[]
}): boolean => {
  const existingPatientReference = patientReferenceOf(existing)
  if (Option.isSome(patientNamedByIncoming) && Option.isSome(existingPatientReference)) {
    const matchNamedByExisting = RecordWithCandidates.gradedMatchesOf(
      patientNamedByIncoming.value
    ).find(({ resource: serverPatient }) =>
      namesServerPatient(existingPatientReference.value, serverPatient)
    )
    if (matchNamedByExisting !== undefined) {
      return !MatchGrade.mayNotNeedAdditionalReview(matchNamedByExisting.grade)
    }
    const existingPatientLiteral = existingPatientReference.value.reference
    const { provisionalLiterals } = patientNamedByIncoming.value.record
    if (existingPatientLiteral !== null && !provisionalLiterals.includes(existingPatientLiteral)) {
      return true
    }
  }
  return nameDifferentPatientsAsWritten(incomingResource, existing, differencesFromExisting)
}

export { isFiledUnderAnotherPatient }
