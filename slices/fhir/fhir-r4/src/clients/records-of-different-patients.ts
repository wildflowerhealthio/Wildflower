/**
 * Records of different patients: whether a stored record that shares an
 * identifier with a query's resource is a record of another patient than
 * it, and how sure it is that the two records' patients are one. Sources
 * reuse numbers.
 *
 * @packageDocumentation
 */
import { Array, Match, Option } from 'effect'

import {
  identifierEquivalence,
  isQualifiedIdentifier,
  type QualifiedIdentifierType,
  type ReferenceType,
} from '../data-types/complex/identifier-and-reference.ts'
import type { FhirResourceWithId } from '../resources/fhir-resource-with-id.ts'
import type { FhirResource } from '../resources/fhir-resource.ts'
import * as LiteralReference from '../resources/literal-reference.ts'
import * as PatientSubject from '../resources/patient-subject.ts'
import { referenceNames } from '../resources/reference-names.ts'

import * as MatchGrade from './match-grade.ts'
import * as ResourceMatch from './resource-match.ts'

/**
 * The qualified identifier `patientReference` names its patient by,
 * whatever literal and `type` it also carries. An identifier says who the
 * patient is wherever the record is held, so it is compared before any
 * literal.
 */
const identifierIfNamedBy = (
  patientReference: ReferenceType
): Option.Option<QualifiedIdentifierType> =>
  Option.filter(Option.fromNullable(patientReference.identifier), isQualifiedIdentifier)

/**
 * Whether the literals of two patient references name different resources
 * (`LiteralReference.nameSameResource`: the same base, type and id,
 * whatever version either pins). A reference with no literal names a
 * different resource from any.
 */
const literalsNameDifferentResources = (
  queryPatientReference: ReferenceType,
  storedPatientReference: ReferenceType
): boolean =>
  Option.zipWith(
    Option.fromNullable(queryPatientReference.reference),
    Option.fromNullable(storedPatientReference.reference),
    (queryLiteral, storedLiteral) => !LiteralReference.nameSameResource(queryLiteral, storedLiteral)
  ).pipe(Option.getOrElse(() => true))

/**
 * Whether two patient references differ as written:
 *
 * - Both give an identifier: they differ when the identifiers do.
 * - Neither gives an identifier: they differ when their literals name
 *   different resources ({@link literalsNameDifferentResources}).
 * - One gives an identifier and the other a literal alone: they differ.
 *
 * @remarks
 * Two literals are only compared when no identifier is. Two that name one
 * resource are then the one sign that the two name one patient: a caller
 * that writes a Patient under an id derived from her identifier
 * (`localResourceId`) names her by the same literal each time, so a record
 * it stored earlier carries the literal its query's resource does.
 */
const patientReferencesDifferAsWritten = (
  queryPatientReference: ReferenceType,
  storedPatientReference: ReferenceType
): boolean =>
  Match.value({
    queryPatientIdentifier: identifierIfNamedBy(queryPatientReference),
    storedPatientIdentifier: identifierIfNamedBy(storedPatientReference),
  }).pipe(
    Match.when(
      { queryPatientIdentifier: Option.isSome, storedPatientIdentifier: Option.isSome },
      ({ queryPatientIdentifier, storedPatientIdentifier }) =>
        !identifierEquivalence(queryPatientIdentifier.value, storedPatientIdentifier.value)
    ),
    Match.when(
      { queryPatientIdentifier: Option.isNone, storedPatientIdentifier: Option.isNone },
      () => literalsNameDifferentResources(queryPatientReference, storedPatientReference)
    ),
    Match.orElse(() => true)
  )

/**
 * `patientReference` naming a Patient: with `type` `Patient` when it gives
 * none. R4 leaves `Reference.type` optional, and the field it is held in
 * already says it is the record's patient.
 */
const typedAsPatientWhenUntyped = (patientReference: ReferenceType): ReferenceType =>
  patientReference.type === null ? { ...patientReference, type: 'Patient' } : patientReference

/** Those of `storedPatientsMatchedToPatientOfQuery` that `storedPatientReference` names (`referenceNames`: one by a literal, every one that carries it by an identifier). */
const matchedStoredPatientsNamedBy = (
  storedPatientReference: ReferenceType,
  storedPatientsMatchedToPatientOfQuery: readonly ResourceMatch.Type[]
): readonly ResourceMatch.Type[] => {
  const reference = typedAsPatientWhenUntyped(storedPatientReference)
  return storedPatientsMatchedToPatientOfQuery.filter(({ resource }) =>
    referenceNames(reference, resource)
  )
}

/**
 * How sure it is that the patient of `stored`, a stored record that shares
 * an identifier with `queryResource`, is the patient `queryResource` names:
 * the worst grade among the stored Patients matched to the query's patient
 * that `stored` names ({@link matchedStoredPatientsNamedBy}).
 *
 * Say a query's resource is a weight of Tyra's numbered W-1, and the store
 * holds a weight numbered W-1 whose patient is `Patient/p-7`. Tyra has been
 * matched to stored Patients, each on a basis
 * (`storedPatientsMatchedToPatientOfQuery`). When `Patient/p-7` is one of
 * them, this is that match's grade: `certain` when p-7 is Tyra's one record
 * by identifier, `probable` for a namesake born the same day.
 *
 * @returns `None` when either record names no patient, and when `stored`
 *   names none of the matched Patients
 */
const gradeOfPatientMatchBetween = (
  queryResource: FhirResource,
  storedPatientsMatchedToPatientOfQuery: readonly ResourceMatch.Type[],
  stored: FhirResourceWithId
): Option.Option<MatchGrade.Type> =>
  Option.zipWith(
    PatientSubject.referenceIfNamed(PatientSubject.of(queryResource)),
    PatientSubject.referenceIfNamed(PatientSubject.of(stored)),
    (_queryPatientReference, storedPatientReference) =>
      matchedStoredPatientsNamedBy(
        storedPatientReference,
        storedPatientsMatchedToPatientOfQuery
      ).map(ResourceMatch.gradeOf)
  ).pipe(
    Option.flatMap(
      Array.match({
        onEmpty: () => Option.none(),
        onNonEmpty: (grades) => Option.some(Array.max(grades, MatchGrade.bestFirst)),
      })
    )
  )

/**
 * Whether `stored`, a stored record that shares an identifier with
 * `queryResource`, is a record of another patient than it.
 *
 * - When `stored` names stored Patients matched to the query's patient
 *   ({@link gradeOfPatientMatchBetween}), it is another patient's unless
 *   every one it names is presumed to be the same person
 *   (`MatchGrade.isPresumedMatch`). A `possible` match is not: a twin, born
 *   the same day with the same family name, is one, and so is a Patient
 *   under the same number born another day.
 * - When it names none of them, it is another patient's when the two
 *   patient references differ as written
 *   ({@link patientReferencesDifferAsWritten}).
 *
 * `false` when either names no patient (`PatientSubject.of`).
 */
const areRecordsOfDifferentPatients = (
  queryResource: FhirResource,
  storedPatientsMatchedToPatientOfQuery: readonly ResourceMatch.Type[],
  stored: FhirResourceWithId
): boolean =>
  Option.zipWith(
    PatientSubject.referenceIfNamed(PatientSubject.of(queryResource)),
    PatientSubject.referenceIfNamed(PatientSubject.of(stored)),
    (queryPatientReference, storedPatientReference) =>
      gradeOfPatientMatchBetween(queryResource, storedPatientsMatchedToPatientOfQuery, stored).pipe(
        Option.match({
          onSome: (gradeOfPatientMatch) => !MatchGrade.isPresumedMatch(gradeOfPatientMatch),
          onNone: () =>
            patientReferencesDifferAsWritten(queryPatientReference, storedPatientReference),
        })
      )
  ).pipe(Option.getOrElse(() => false))

export { areRecordsOfDifferentPatients, gradeOfPatientMatchBetween }
