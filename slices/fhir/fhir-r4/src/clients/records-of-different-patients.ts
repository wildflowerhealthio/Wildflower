/**
 * Records of different patients: how sure it is that the patient of a
 * stored record that shares an identifier with a query's resource is the
 * patient the query's resource names, and whether the two name their
 * patients differently when nothing says how sure. Sources reuse numbers.
 *
 * @packageDocumentation
 */
import { Array, Option } from 'effect'

import {
  identifierEquivalence,
  isQualifiedIdentifier,
  type QualifiedIdentifierType,
  type ReferenceType,
} from '../data-types/complex/identifier-and-reference.ts'
import type { FhirResourceWithId } from '../resources/fhir-resource-with-id.ts'
import type { FhirResource } from '../resources/fhir-resource.ts'
import * as LiteralReference from '../resources/literal-reference.ts'
import { typedAsPatientWhenUntyped } from '../resources/patient-reference.ts'
import * as PatientSubject from '../resources/patient-subject.ts'
import { referenceNames } from '../resources/reference-names.ts'

import * as MatchBasis from './match-basis.ts'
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
 * - Else they differ when their literals name different resources
 *   ({@link literalsNameDifferentResources}), so an identifier on one side
 *   and no literal on the other differ.
 *
 * @remarks
 * Two literals that name one resource are a sign that the two name one
 * patient, whichever side also gives an identifier: a caller that writes a
 * Patient under an id derived from her identifier (`localResourceId`)
 * names her by the same literal each time, so a record it stored earlier
 * carries the literal its query's resource does.
 */
const patientReferencesDifferAsWritten = (
  queryPatientReference: ReferenceType,
  storedPatientReference: ReferenceType
): boolean =>
  Option.zipWith(
    identifierIfNamedBy(queryPatientReference),
    identifierIfNamedBy(storedPatientReference),
    (queryPatientIdentifier, storedPatientIdentifier) =>
      !identifierEquivalence(queryPatientIdentifier, storedPatientIdentifier)
  ).pipe(
    Option.getOrElse(() =>
      literalsNameDifferentResources(queryPatientReference, storedPatientReference)
    )
  )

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
 * The stored Patients that `stored` names, of those matched to the patient
 * `queryResource` names ({@link matchedStoredPatientsNamedBy}); `None` when
 * either record names no patient, and when `stored` names none of them.
 */
const matchesOfPatientNamedBy = (
  queryResource: FhirResource,
  storedPatientsMatchedToPatientOfQuery: readonly ResourceMatch.Type[],
  stored: FhirResourceWithId
): Option.Option<Array.NonEmptyReadonlyArray<ResourceMatch.Type>> =>
  Option.zipWith(
    PatientSubject.referenceIfNamed(PatientSubject.of(queryResource)),
    PatientSubject.referenceIfNamed(PatientSubject.of(stored)),
    (_queryPatientReference, storedPatientReference) =>
      matchedStoredPatientsNamedBy(storedPatientReference, storedPatientsMatchedToPatientOfQuery)
  ).pipe(Option.filter(Array.isNonEmptyReadonlyArray))

/**
 * How sure it is that the patient of `stored`, a stored record that shares
 * an identifier with `queryResource`, is the patient `queryResource` names:
 * the worst grade among the stored Patients matched to the query's patient
 * that `stored` names ({@link matchesOfPatientNamedBy}).
 *
 * Say a query's resource is a weight of Tyra's numbered W-1, and the store
 * holds a weight numbered W-1 whose patient is `Patient/p-7`. Tyra has been
 * matched to stored Patients, each on a basis
 * (`storedPatientsMatchedToPatientOfQuery`). When `Patient/p-7` is one of
 * them, this is that match's grade: `certain` when p-7 is Tyra's one record
 * by identifier, `probable` for a namesake born the same day, `possible`
 * for a twin, born the same day with the same family name, and for a
 * Patient under the same number born another day.
 *
 * @returns `None` when either record names no patient, and when `stored`
 *   names none of the matched Patients
 */
const gradeOfPatientMatchBetween = (
  queryResource: FhirResource,
  storedPatientsMatchedToPatientOfQuery: readonly ResourceMatch.Type[],
  stored: FhirResourceWithId
): Option.Option<MatchGrade.Type> =>
  Option.map(
    matchesOfPatientNamedBy(queryResource, storedPatientsMatchedToPatientOfQuery, stored),
    (matches) => Array.max(Array.map(matches, ResourceMatch.gradeOf), MatchGrade.bestFirst)
  )

/**
 * Whether the patient of `stored` is evidently another than the one
 * `queryResource` names, though they were matched: there is evidence that
 * each stored Patient `stored` names is a different entity than the query's
 * patient (`MatchBasis.evidenceOfDifferentEntitiesOf`), a Patient under her
 * number born another day, say. `false` when `stored` names none of the
 * matched Patients, and when any it names may be hers.
 */
const isMatchedPatientEvidentlyAnother = (
  queryResource: FhirResource,
  storedPatientsMatchedToPatientOfQuery: readonly ResourceMatch.Type[],
  stored: FhirResourceWithId
): boolean =>
  Option.exists(
    matchesOfPatientNamedBy(queryResource, storedPatientsMatchedToPatientOfQuery, stored),
    Array.every(({ basis }) => Option.isSome(MatchBasis.evidenceOfDifferentEntitiesOf(basis)))
  )

/**
 * Whether `queryResource` and `stored` each name a patient
 * (`PatientSubject.of`), and the two patient references differ as written
 * ({@link patientReferencesDifferAsWritten}). What says two records are of
 * different patients when no grade does ({@link gradeOfPatientMatchBetween}).
 */
const patientReferencesOfRecordsDifferAsWritten = (
  queryResource: FhirResource,
  stored: FhirResourceWithId
): boolean =>
  Option.zipWith(
    PatientSubject.referenceIfNamed(PatientSubject.of(queryResource)),
    PatientSubject.referenceIfNamed(PatientSubject.of(stored)),
    patientReferencesDifferAsWritten
  ).pipe(Option.getOrElse(() => false))

export {
  gradeOfPatientMatchBetween,
  isMatchedPatientEvidentlyAnother,
  patientReferencesOfRecordsDifferAsWritten,
}
