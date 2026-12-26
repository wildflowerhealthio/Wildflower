/**
 * Records of different patients: whether a stored record that shares an
 * identifier with a query's resource is a record of another patient than it.
 * Sources reuse numbers.
 *
 * @packageDocumentation
 */
import { Option } from 'effect'
import type { ReferenceType } from '../data-types/complex/identifier-and-reference.ts'
import type { FhirResourceWithId } from '../resources/fhir-resource-with-id.ts'
import type { FhirResource } from '../resources/fhir-resource.ts'
import * as LogicalReference from '../resources/logical-reference.ts'
import { patientReferenceOf } from '../resources/patient-reference.ts'
import { referenceNames } from '../resources/reference-names.ts'

import * as MatchBasis from './match-basis.ts'
import * as MatchGrade from './match-grade.ts'
import type * as ResourceMatch from './resource-match.ts'

/**
 * What `patientReference` names its patient by, when that is a type and a
 * qualified identifier, whatever literal it also carries. An identifier
 * says who the patient is wherever the record is held, so it is compared
 * before any literal.
 */
const logicalReferenceIfNamedByIdentifier = (
  patientReference: ReferenceType
): Option.Option<LogicalReference.Type> =>
  LogicalReference.tryFromReference({ ...patientReference, reference: null })

/**
 * Whether two patient references differ as written, the first of these
 * that applies:
 *
 * 1. Both give an identifier: they differ when the identifiers do.
 * 2. One gives an identifier and the other a literal alone: they differ.
 * 3. Neither gives an identifier: they differ when the literals do.
 *
 * @remarks
 * Two literals are only compared when no identifier is. Equal ones are
 * then the one sign that the two name one patient: a caller that writes a
 * Patient under an id derived from her identifier (`localResourceId`)
 * names her by the same literal each time, so a record it stored earlier
 * carries the literal its query's resource does.
 */
const patientReferencesDifferAsWritten = (
  queryPatientReference: ReferenceType,
  storedPatientReference: ReferenceType
): boolean => {
  const queryPatientIdentifier = logicalReferenceIfNamedByIdentifier(queryPatientReference)
  const storedPatientIdentifier = logicalReferenceIfNamedByIdentifier(storedPatientReference)
  if (Option.isSome(queryPatientIdentifier) && Option.isSome(storedPatientIdentifier)) {
    return !LogicalReference.equivalence(
      queryPatientIdentifier.value,
      storedPatientIdentifier.value
    )
  }
  if (Option.isSome(queryPatientIdentifier) || Option.isSome(storedPatientIdentifier)) {
    return true
  }
  return queryPatientReference.reference !== storedPatientReference.reference
}

/**
 * Whether `stored`, a stored record that shares an identifier with
 * `queryResource`, is a record of another patient than it.
 *
 * Say a query's resource is a weight of Tyra's numbered W-1, and the store
 * holds a weight numbered W-1 whose patient is `Patient/p-7`. `stored` is
 * the store's weight, and the question is whether `Patient/p-7` is Tyra.
 * Tyra has been matched to stored Patients, each on a basis
 * (`storedPatientsMatchedToPatientOfQuery`):
 *
 * - When `stored` names some of them (`referenceNames`: one by a literal,
 *   every one that carries it by an identifier), it is hers when every one
 *   it names is presumed to be the same person (`MatchGrade.isPresumedMatch`).
 *   A `possible` match is not: a twin, born the same day with the same
 *   family name, is one, and so is a Patient under the same number born
 *   another day.
 * - When it names none of them, it is another patient's when the two
 *   patient references differ as written
 *   ({@link patientReferencesDifferAsWritten}).
 *
 * `false` when either names no patient.
 */
const areRecordsOfDifferentPatients = (
  queryResource: FhirResource,
  storedPatientsMatchedToPatientOfQuery: readonly ResourceMatch.Type[],
  stored: FhirResourceWithId
): boolean => {
  const queryPatientReference = patientReferenceOf(queryResource)
  const storedPatientReference = patientReferenceOf(stored)
  if (Option.isNone(queryPatientReference) || Option.isNone(storedPatientReference)) {
    return false
  }

  const matchedStoredPatientsNamed = storedPatientsMatchedToPatientOfQuery.filter(({ resource }) =>
    referenceNames(storedPatientReference.value, resource)
  )
  if (matchedStoredPatientsNamed.length > 0) {
    const everyNamedPatientIsPresumedSame = matchedStoredPatientsNamed.every(({ basis }) =>
      MatchGrade.isPresumedMatch(MatchBasis.gradeOf(basis))
    )
    return !everyNamedPatientIsPresumedSame
  }
  return patientReferencesDifferAsWritten(queryPatientReference.value, storedPatientReference.value)
}

export { areRecordsOfDifferentPatients }
