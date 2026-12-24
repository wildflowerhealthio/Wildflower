/**
 * The patient of a record: what an import knows of the patient one of its
 * records names, which the matcher tells a record of another patient apart
 * by (`gradeExactMatches`). Which record of the import a reference names is
 * known here and nowhere in the matcher.
 *
 * @packageDocumentation
 */
import {
  gradeExactMatches,
  MatchQuery,
  type PatientOfQuery,
  type ResourceMatch,
} from '@wildflowerhealthio/fhir-r4/clients'
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type EquivalentLiteralReferences,
  LogicalReference,
  patientReferenceOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'

import {
  ExternalReferenceExactMatches,
  IncomingResource,
  OnePerRecord,
  RecordKeyIndex,
  RecordWithCandidates,
} from '../../domain/index.ts'
import { isSourceFile } from '../../formats/index.ts'

/** What tells whom a record of an import is about. */
interface ImportWithCandidates {
  /** Each record of the import, beside what the server holds of it. */
  readonly recordsWithCandidates: OnePerRecord.Type<RecordWithCandidates.Type>
  /** Which record of the import a reference names. */
  readonly recordKeyIndex: RecordKeyIndex.Type
  /** What the server holds of the targets of the import's external references. */
  readonly externalReferenceExactMatches: ExternalReferenceExactMatches.Type
  /** The literal references that name one record of the import. */
  readonly equivalentLiteralReferences: EquivalentLiteralReferences.Type
}

/**
 * The server Patients matched to the patient `incomingPatientReference`
 * names, each on its basis: those found for the Patient of the import it
 * names; when the import holds none, those found for it as an external
 * reference, by the identifier it names them by.
 */
const serverPatientsMatchedTo = (
  { recordsWithCandidates, recordKeyIndex, externalReferenceExactMatches }: ImportWithCandidates,
  incomingPatientReference: ReferenceType
): readonly ResourceMatch.GradedMatch[] =>
  RecordKeyIndex.recordKeyNamedBy(recordKeyIndex, incomingPatientReference).pipe(
    Option.flatMap((key) => OnePerRecord.get(recordsWithCandidates, key)),
    Option.map(RecordWithCandidates.gradedMatchesOf),
    Option.orElse(() =>
      Option.map(LogicalReference.tryFromReference(incomingPatientReference), (externalReference) =>
        gradeExactMatches({
          query: MatchQuery.fromLogicalReference(externalReference),
          exactMatches: ExternalReferenceExactMatches.exactMatchesOf(
            externalReferenceExactMatches,
            externalReference
          ),
          storedUnderDerivedId: Option.none(),
          patientOfQuery: Option.none(),
        })
      )
    ),
    Option.getOrElse(() => [])
  )

/**
 * What `importWithCandidates` knows of the patient `recordWithCandidates`
 * names: the server Patients matched to that patient
 * ({@link serverPatientsMatchedTo}), and the import's equivalent literal
 * references. `None` for a record that names no patient, and for a source
 * file, a DocumentReference holding the import's own copy of a picked file:
 * its type can be a patient's record, but it is no one's.
 *
 * @remarks
 * It reads what Find gave the record's patient, never a suggestion, so no
 * order of the records changes it.
 */
const patientOfRecord = (
  importWithCandidates: ImportWithCandidates,
  recordWithCandidates: RecordWithCandidates.Type
): Option.Option<PatientOfQuery> => {
  const incomingResource = IncomingResource.resourceOf(recordWithCandidates)
  if (isSourceFile(incomingResource)) return Option.none()
  return Option.map(patientReferenceOf(incomingResource), (incomingPatientReference) => ({
    matches: serverPatientsMatchedTo(importWithCandidates, incomingPatientReference),
    equivalentLiteralReferences: importWithCandidates.equivalentLiteralReferences,
  }))
}

/**
 * Each record of `importWithCandidates` with its identity matches graded
 * knowing its patient ({@link patientOfRecord},
 * `RecordWithCandidates.withIdentityMatchesGraded`), in the order of
 * `recordsWithCandidates`.
 */
const gradeIdentityMatchesKnowingPatients = (
  importWithCandidates: ImportWithCandidates,
  recordsWithCandidates: readonly RecordWithCandidates.Type[]
): readonly RecordWithCandidates.Type[] =>
  recordsWithCandidates.map((recordWithCandidates) =>
    RecordWithCandidates.withIdentityMatchesGraded(
      recordWithCandidates,
      patientOfRecord(importWithCandidates, recordWithCandidates)
    )
  )

export { gradeIdentityMatchesKnowingPatients, patientOfRecord }
export type { ImportWithCandidates }
