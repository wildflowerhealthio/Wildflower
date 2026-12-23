/**
 * Identity matches of another patient: which of the server records that
 * share an identifier with an incoming record are filed under another
 * patient than it. Sources reuse numbers.
 *
 * @packageDocumentation
 */
import { MatchGrade, MatchQuery, type ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  type FhirResourceWithId,
  LiteralReference,
  literalReferenceOf,
  LogicalReference,
  patientFieldOf,
  patientReferenceOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'

import {
  DifferencesMemo,
  IncomingResource,
  OnePerRecord,
  RecordKeyIndex,
  RecordWithCandidates,
} from '../../domain/index.ts'
import { isSourceFile } from '../../formats/index.ts'

/** What tells whom a record of an import, or a server record matched to it, is about. */
interface ImportWithCandidates {
  /** Each record of the import, beside what the server holds of it. */
  readonly recordsWithCandidates: OnePerRecord.Type<RecordWithCandidates.Type>
  /** Which record of the import a reference names. */
  readonly recordKeyIndex: RecordKeyIndex.Type
  /** How the references of the import and the server records compare. */
  readonly differencesMemo: DifferencesMemo.Type
}

/** The Patient of the import `incomingPatientReference` names; `None` when the import holds none. */
const patientOfImportNamedBy = (
  { recordsWithCandidates, recordKeyIndex }: ImportWithCandidates,
  incomingPatientReference: ReferenceType
): Option.Option<RecordWithCandidates.Type> =>
  RecordKeyIndex.recordKeyNamedBy(recordKeyIndex, incomingPatientReference).pipe(
    Option.flatMap((key) => OnePerRecord.get(recordsWithCandidates, key)),
    Option.filter((named) => IncomingResource.resourceTypeOf(named) === 'Patient')
  )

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
 * The ones of `matchesOfIncomingPatient`, the server Patients matched to an
 * incoming record's patient, that `existingPatientReference` names:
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
 * Whether a server Patient matched to an incoming record's patient is taken
 * to be the same person. A `possible` match is not: a twin, born the same
 * day with the same family name, is one, and so is a Patient under the same
 * number born another day.
 */
const isTakenToBeSamePerson = ({ grade }: ResourceMatch.GradedMatch): boolean =>
  MatchGrade.mayNotNeedAdditionalReview(grade)

/**
 * Whether `existing`, a server record that shares an identifier with
 * `incomingResource`, is filed under another patient than it.
 *
 * Say a file holds Tyra and a weight of hers numbered W-1, and the server
 * holds a weight numbered W-1 whose patient is `Patient/p-7`. `existing` is
 * the server's weight, and the question is whether `Patient/p-7` is Tyra.
 * Find has matched Tyra to server Patients, each at a grade:
 *
 * - When `existing` names some of them ({@link matchesNamedBy}), it is hers
 *   when every one it names is taken to be her ({@link isTakenToBeSamePerson}).
 * - When it names, by a literal, a server record that is none of them and not
 *   one the import writes her under, it is another patient's.
 * - Otherwise they cannot tell, and it is another patient's when the two
 *   references differ (`DifferencesMemo.differencesOf`).
 *
 * `false` when either names no patient.
 */
const isOfAnotherPatient = (
  importWithCandidates: ImportWithCandidates,
  incomingResource: FhirResource,
  existing: FhirResource
): boolean => {
  const incomingPatientReference = patientReferenceOf(incomingResource)
  const existingPatientReference = patientReferenceOf(existing)
  if (Option.isNone(incomingPatientReference) || Option.isNone(existingPatientReference)) {
    return false
  }

  const incomingPatient = patientOfImportNamedBy(
    importWithCandidates,
    incomingPatientReference.value
  )
  if (Option.isSome(incomingPatient)) {
    const matchesNamedByExisting = matchesNamedBy(
      existingPatientReference.value,
      RecordWithCandidates.gradedMatchesOf(incomingPatient.value)
    )
    if (matchesNamedByExisting.length > 0) {
      return !matchesNamedByExisting.every(isTakenToBeSamePerson)
    }
    const { provisionalLiterals } = incomingPatient.value.record
    const namesAnotherServerRecord = Option.exists(
      serverLiteralNamedBy(existingPatientReference.value),
      (serverLiteral) => !provisionalLiterals.includes(serverLiteral)
    )
    if (namesAnotherServerRecord) return true
  }

  const patientField = patientFieldOf(incomingResource)
  return DifferencesMemo.differencesOf(
    importWithCandidates.differencesMemo,
    incomingResource,
    existing
  ).some(({ field }) => Option.contains(patientField, field))
}

/**
 * The identity matches of `recordWithCandidates` that are filed under
 * another patient than it ({@link isOfAnotherPatient}); none for a source
 * file, a DocumentReference holding the import's own copy of a picked file:
 * its type can be a patient's record, but it is no one's.
 *
 * @remarks
 * It reads the server records as stored and what Find gave the record's
 * Patient, never a suggestion, so no order of the records changes it.
 */
const identityMatchesOfAnotherPatient = (
  importWithCandidates: ImportWithCandidates,
  recordWithCandidates: RecordWithCandidates.Type
): readonly FhirResourceWithId[] => {
  const incomingResource = IncomingResource.resourceOf(recordWithCandidates)
  if (isSourceFile(incomingResource)) return []
  return RecordWithCandidates.identityMatchesOf(recordWithCandidates).filter((identityMatch) =>
    isOfAnotherPatient(importWithCandidates, incomingResource, identityMatch)
  )
}

export { identityMatchesOfAnotherPatient }
export type { ImportWithCandidates }
