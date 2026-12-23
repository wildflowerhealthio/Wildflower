/**
 * Is filed under another patient: whether a server record that shares an
 * identifier with an incoming record is another patient's. Sources reuse
 * numbers.
 *
 * @packageDocumentation
 */
import { MatchGrade, MatchQuery, type ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  LiteralReference,
  literalReferenceOf,
  LogicalReference,
  namesPatient,
  patientFieldOf,
  patientReferenceOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'

import { type Difference, RecordWithCandidates } from '../../domain/index.ts'

/**
 * The `Type/id` `existingPatientReference` names on the server that holds
 * it: its literal when that is relative, without the version it may pin
 * (`LiteralReference.parse`). `None` when it has no literal, an absolute
 * one, whose server is not known to be this one, or one R4's grammar does
 * not read.
 */
const serverLiteralNamedBy = (existingPatientReference: ReferenceType): Option.Option<string> =>
  Option.fromNullable(existingPatientReference.reference).pipe(
    Option.flatMap(LiteralReference.parse),
    Option.filter(({ base }) => Option.isNone(base)),
    Option.map(({ resourceType, id }) => `${resourceType}/${id}`)
  )

/**
 * The ones of `matchesOfIncomingPatient`, the server Patients matched to the
 * Patient an incoming record names, that `existingPatientReference` names:
 *
 * - by a literal: the one stored under it ({@link serverLiteralNamedBy});
 * - by an identifier alone (`LogicalReference.tryFromReference`): every one
 *   that carries it, since a number says who it identifies and not where
 *   they are stored, and sources reuse numbers.
 *
 * None when it names none of them, or names no one.
 */
const matchesNamedBy = (
  existingPatientReference: ReferenceType,
  matchesOfIncomingPatient: readonly ResourceMatch.GradedMatch[]
): readonly ResourceMatch.GradedMatch[] => {
  if (existingPatientReference.reference !== null) {
    const serverLiteral = serverLiteralNamedBy(existingPatientReference)
    return matchesOfIncomingPatient.filter(({ resource: serverPatient }) =>
      Option.contains(serverLiteral, literalReferenceOf(serverPatient))
    )
  }
  return Option.match(LogicalReference.tryFromReference(existingPatientReference), {
    onNone: () => [],
    onSome: (logicalReference) =>
      matchesOfIncomingPatient.filter(({ resource: serverPatient }) =>
        MatchQuery.qualifiedIdentifiersOf(serverPatient).some((identifier) =>
          LogicalReference.equivalence(
            logicalReference,
            LogicalReference.make(serverPatient.resourceType, identifier)
          )
        )
      ),
  })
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
 * Say a file holds Tyra and a weight of hers numbered W-1, and the server
 * holds a weight numbered W-1 whose patient is `Patient/p-7`. `existing` is
 * the server's weight, and the question is whether `Patient/p-7` is Tyra.
 * Find has matched Tyra to server Patients, each at a grade
 * (`RecordWithCandidates.gradedMatchesOf`), and they answer, in three steps:
 *
 * 1. `existing` names some of her matches ({@link matchesNamedBy}): the same
 *    patient when every one it names is graded `certain` or `probable`
 *    (`MatchGrade.mayNotNeedAdditionalReview`), another when any is
 *    `possible`. A twin, born the same day with the same family name, is a
 *    `possible` match, and so is a Patient under the same number born
 *    another day.
 * 2. `existing` names, by a literal, a server record that is none of her
 *    matches and not one the import writes her under: another patient.
 * 3. Otherwise her matches cannot tell, and the two references are compared
 *    as written ({@link nameDifferentPatientsAsWritten}): the import holds
 *    no such Patient, or `existing` names its patient by an identifier none
 *    of her matches carries, by an absolute URL, or by a literal the import
 *    writes her under.
 *
 * @param incomingResource - The incoming record's resource
 * @param patientNamedByIncoming - The Patient of the import
 *   `incomingResource` names as its patient, beside what the server holds of
 *   it; `None` when the import holds none
 * @param existing - The server record, as the server holds it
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
    const matchesNamedByExisting = matchesNamedBy(
      existingPatientReference.value,
      RecordWithCandidates.gradedMatchesOf(patientNamedByIncoming.value)
    )
    if (matchesNamedByExisting.length > 0) {
      return !matchesNamedByExisting.every(({ grade }) =>
        MatchGrade.mayNotNeedAdditionalReview(grade)
      )
    }
    const { provisionalLiterals } = patientNamedByIncoming.value.record
    const namesAnotherServerRecord = Option.exists(
      serverLiteralNamedBy(existingPatientReference.value),
      (serverLiteral) => !provisionalLiterals.includes(serverLiteral)
    )
    if (namesAnotherServerRecord) return true
  }
  return nameDifferentPatientsAsWritten(incomingResource, existing, differencesFromExisting)
}

export { isFiledUnderAnotherPatient }
