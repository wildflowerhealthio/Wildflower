/**
 * Records of different patients: whether a stored record that shares an
 * identifier with a query's resource is a record of another patient than it.
 * Sources reuse numbers.
 *
 * @packageDocumentation
 */
import { Option, type Record } from 'effect'
import type { ReferenceType } from '../data-types/complex/identifier-and-reference.ts'
import * as EquivalentLiteralReferences from '../resources/equivalent-literal-references.ts'
import { type FhirResourceWithId, literalReferenceOf } from '../resources/fhir-resource-with-id.ts'
import type { FhirResource } from '../resources/fhir-resource.ts'
import * as LiteralReference from '../resources/literal-reference.ts'
import * as LogicalReference from '../resources/logical-reference.ts'
import { patientFieldOf, patientReferenceOf } from '../resources/patient-reference.ts'

import { diffJson } from './field-diff.ts'
import * as MatchBasis from './match-basis.ts'
import * as MatchGrade from './match-grade.ts'
import * as MatchQuery from './match-query.ts'
import { normalizedFieldsOf } from './normalized-encode.ts'
import type { GradedMatch } from './resource-match.ts'

/**
 * What is known of the patient a query's resource names, which says whether
 * a stored record is hers too.
 */
interface PatientOfQuery {
  /** The stored Patients matched to that patient, each on its basis. */
  readonly matches: readonly GradedMatch[]
  /**
   * The literal references that name one thing, where the query's resource
   * and the store spell a reference to it differently.
   */
  readonly equivalentLiteralReferences: EquivalentLiteralReferences.Type
}

/**
 * The `Type/id` `storedPatientReference` names on the server that holds it:
 * its literal when that is relative, without the version it may pin
 * (`LiteralReference.parse`). `None` when it has no literal, an absolute
 * one, whose server is not known to be this one, or one R4's grammar does
 * not read.
 */
const serverLiteralNamedBy = (storedPatientReference: ReferenceType): Option.Option<string> =>
  Option.fromNullable(storedPatientReference.reference).pipe(
    Option.flatMap(LiteralReference.parse),
    Option.filter(({ base }) => Option.isNone(base)),
    Option.map(({ resourceType, id }) => `${resourceType}/${id}`)
  )

/**
 * The ones of `matchesOfQueryPatient`, the stored Patients matched to the
 * patient of a query, that `storedPatientReference` names:
 *
 * - by a literal: the one stored under it ({@link serverLiteralNamedBy});
 * - by an identifier alone (`LogicalReference.tryFromReference`): every one
 *   that carries it, since a number says who it identifies and not where
 *   they are stored, and sources reuse numbers.
 *
 * None when it names none of them.
 */
const matchesNamedBy = (
  storedPatientReference: ReferenceType,
  matchesOfQueryPatient: readonly GradedMatch[]
): readonly GradedMatch[] => {
  if (storedPatientReference.reference !== null) {
    const serverLiteral = serverLiteralNamedBy(storedPatientReference)
    return matchesOfQueryPatient.filter(({ resource: storedPatient }) =>
      Option.contains(serverLiteral, literalReferenceOf(storedPatient))
    )
  }
  return Option.match(LogicalReference.tryFromReference(storedPatientReference), {
    onNone: () => [],
    onSome: (logicalReference) =>
      matchesOfQueryPatient.filter(({ resource: storedPatient }) =>
        MatchQuery.qualifiedIdentifiersOf(storedPatient).some((identifier) =>
          LogicalReference.equivalence(
            logicalReference,
            LogicalReference.make(storedPatient.resourceType, identifier)
          )
        )
      ),
  })
}

/**
 * Whether a stored Patient matched to the patient of a query is taken to be
 * the same person. A `possible` match is not: a twin, born the same day with
 * the same family name, is one, and so is a Patient under the same number
 * born another day.
 */
const isTakenToBeSamePerson = ({ basis }: GradedMatch): boolean =>
  MatchGrade.mayNotNeedAdditionalReview(MatchBasis.gradeOf(basis))

/**
 * `resource`'s top-level fields as its schema encodes them, the spelling of
 * every reference it holds unified
 * (`EquivalentLiteralReferences.withReferenceSpellingsUnified`); `None` when
 * it does not encode to an object.
 */
const fieldsWithSpellingsUnifiedOf = (
  equivalentLiteralReferences: EquivalentLiteralReferences.Type,
  resource: FhirResource
): Option.Option<Record.ReadonlyRecord<string, unknown>> =>
  normalizedFieldsOf(
    EquivalentLiteralReferences.withReferenceSpellingsUnified(equivalentLiteralReferences, resource)
  )

/**
 * Whether `queryResource` and `stored` name their patient differently as
 * written: the field both name their patient in differs between them, their
 * references compared by what they name
 * (`EquivalentLiteralReferences.withReferenceSpellingsUnified`).
 */
const namePatientDifferently = (
  equivalentLiteralReferences: EquivalentLiteralReferences.Type,
  queryResource: FhirResource,
  stored: FhirResource
): boolean => {
  const patientField = patientFieldOf(queryResource)
  return Option.zipWith(
    fieldsWithSpellingsUnifiedOf(equivalentLiteralReferences, stored),
    fieldsWithSpellingsUnifiedOf(equivalentLiteralReferences, queryResource),
    (storedFields, queryFields) =>
      diffJson(storedFields, queryFields).some(({ path: [field] }) =>
        Option.contains(patientField, field)
      )
  ).pipe(Option.getOrElse(() => false))
}

/**
 * Whether `stored`, a stored record that shares an identifier with
 * `queryResource`, is a record of another patient than it.
 *
 * Say a query's resource is a weight of Tyra's numbered W-1, and the store
 * holds a weight numbered W-1 whose patient is `Patient/p-7`. `stored` is
 * the store's weight, and the question is whether `Patient/p-7` is Tyra.
 * Tyra has been matched to stored Patients, each on a basis
 * (`patientOfQuery`'s `matches`):
 *
 * - When `stored` names some of them ({@link matchesNamedBy}), it is hers
 *   when every one it names is taken to be her ({@link isTakenToBeSamePerson}).
 * - When it names none of them, it is another patient's when the two name
 *   their patient differently as written ({@link namePatientDifferently}).
 *
 * `false` when either names no patient.
 */
const areRecordsOfDifferentPatients = (
  patientOfQuery: PatientOfQuery,
  queryResource: FhirResource,
  stored: FhirResourceWithId
): boolean => {
  const queryPatientReference = patientReferenceOf(queryResource)
  const storedPatientReference = patientReferenceOf(stored)
  if (Option.isNone(queryPatientReference) || Option.isNone(storedPatientReference)) {
    return false
  }

  const matchesNamedByStored = matchesNamedBy(storedPatientReference.value, patientOfQuery.matches)
  if (matchesNamedByStored.length > 0) {
    return !matchesNamedByStored.every(isTakenToBeSamePerson)
  }
  return namePatientDifferently(patientOfQuery.equivalentLiteralReferences, queryResource, stored)
}

export { areRecordsOfDifferentPatients }
export type { PatientOfQuery }
