/**
 * Grade identity matches: each record's identity matches given the grade
 * the matcher cannot, since it takes the candidates of another record of
 * the import. One filed under another patient than the record is graded
 * `possible`.
 *
 * @packageDocumentation
 */
import { type FhirResourceWithId, patientReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'

import {
  DifferencesMemo,
  IncomingResource,
  OnePerRecord,
  RecordKeyIndex,
  RecordWithCandidates,
} from '../../domain/index.ts'
import { isSourceFile } from '../../formats/index.ts'
import type * as RecordsWithCandidates from './find-on-server/records-with-candidates.ts'
import { isFiledUnderAnotherPatient } from './is-filed-under-another-patient.ts'

/**
 * `recordWithCandidates` with each identity match filed under another
 * patient than it (`isFiledUnderAnotherPatient`) graded `possible`.
 *
 * @param differencesMemo - The memo of the import's records, which says how
 *   their references and the server records' compare
 * @param patientNamedByIncoming - The Patient of the import the record names
 *   as its patient, beside its candidates; `None` when the import holds none
 * @param recordWithCandidates - The record, its identity matches graded as
 *   the matcher grades them
 *
 * @remarks
 * A source file's identity match is left as graded: a source file is a
 * DocumentReference holding the import's own copy of a picked file, so its
 * type can be a patient's record, but it is no one's.
 */
const withIdentityMatchesGradedAgainstPatient = (
  differencesMemo: DifferencesMemo.Type,
  patientNamedByIncoming: Option.Option<RecordWithCandidates.Type>,
  recordWithCandidates: RecordWithCandidates.Type
): RecordWithCandidates.Type => {
  const incomingResource = IncomingResource.resourceOf(recordWithCandidates)
  if (isSourceFile(incomingResource)) return recordWithCandidates
  return RecordWithCandidates.withIdentityMatchesGradedPossibleWhere(
    recordWithCandidates,
    (identityMatch: FhirResourceWithId) =>
      isFiledUnderAnotherPatient({
        incomingResource,
        patientNamedByIncoming,
        existing: identityMatch,
        differencesFromExisting: DifferencesMemo.differencesOf(
          differencesMemo,
          incomingResource,
          identityMatch
        ),
      })
  )
}

/**
 * The Patient of the import `recordWithCandidates` names as its patient
 * (`patientReferenceOf`, `RecordKeyIndex.recordKeyNamedBy`), beside its
 * candidates; `None` when it names no patient, or the import holds no
 * Patient for the one it names.
 */
const patientNamedBy = (
  recordKeyIndex: RecordKeyIndex.Type,
  candidatesOfEachRecord: OnePerRecord.Type<RecordWithCandidates.Type>,
  recordWithCandidates: RecordWithCandidates.Type
): Option.Option<RecordWithCandidates.Type> =>
  patientReferenceOf(IncomingResource.resourceOf(recordWithCandidates)).pipe(
    Option.flatMap((heldReference) =>
      RecordKeyIndex.recordKeyNamedBy(recordKeyIndex, heldReference)
    ),
    Option.flatMap((namedKey) => OnePerRecord.get(candidatesOfEachRecord, namedKey)),
    Option.filter((named) => IncomingResource.resourceTypeOf(named) === 'Patient')
  )

/**
 * `recordsWithCandidates`, in the same order, each with its identity matches
 * graded ({@link withIdentityMatchesGradedAgainstPatient}) against the Patient of the
 * import it names ({@link patientNamedBy}).
 *
 * @param recordKeyIndex - The import's record key index
 *   (`RecordReferences.Type`'s), which says which record a reference names
 * @param differencesMemo - The differences memo of `recordsWithCandidates`
 * @param recordsWithCandidates - What Find candidates gives
 *
 * @remarks
 * A Patient names no patient, so its own grades are the matcher's and never
 * change here. So each record is graded from what Find gave its Patient,
 * whatever order the records come in.
 */
const gradeIdentityMatches = (
  recordKeyIndex: RecordKeyIndex.Type,
  differencesMemo: DifferencesMemo.Type,
  recordsWithCandidates: RecordsWithCandidates.Type
): RecordsWithCandidates.Type => {
  const candidatesOfEachRecord = OnePerRecord.fromValues(recordsWithCandidates)
  return recordsWithCandidates.map((recordWithCandidates) =>
    withIdentityMatchesGradedAgainstPatient(
      differencesMemo,
      patientNamedBy(recordKeyIndex, candidatesOfEachRecord, recordWithCandidates),
      recordWithCandidates
    )
  )
}

export { gradeIdentityMatches, withIdentityMatchesGradedAgainstPatient }
