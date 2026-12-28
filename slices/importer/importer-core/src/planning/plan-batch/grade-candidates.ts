/**
 * Grade: every candidate of an import made a match, once. It gives each
 * record of the import beside the server records matched to it. A record
 * that names a patient is graded knowing what was found for that patient,
 * which says whether a server record that shares its number is hers. Which
 * record of the import a reference names is known here and nowhere in the
 * matcher (`gradeCandidates`).
 *
 * @packageDocumentation
 */
import {
  gradeCandidatesByIdentifier,
  gradeCandidates,
  MatchQuery,
  type ResourceMatch,
} from '@wildflowerhealthio/fhir-r4/clients'
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResourceWithId,
  LogicalReference,
  PatientSubject,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Either, HashMap, Option } from 'effect'

import {
  LogicalReferenceMap,
  IncomingResource,
  type RecordKey,
  RecordKeyed,
  RecordKeyIndex,
  type RecordWithCandidates,
  RecordWithMatches,
} from '../../domain/index.ts'
import { patientSubjectOfRecord } from './patient-subject-of-record.ts'

/** An import with every match of it graded: its records with matches, in plan order, and its external references' matches. */
interface ImportAsGraded {
  readonly recordsWithMatches: readonly RecordWithMatches.Type[]
  readonly externalReferenceTargetMatches: LogicalReferenceMap.Type<readonly ResourceMatch.Type[]>
}

/**
 * Every server record matched to the record of `recordWithCandidates`, each
 * once, best grade first, as the matcher grades what was found for a query
 * (`gradeCandidates`).
 *
 * @param serverPatientsMatchedToPatientOfRecord - The server Patients
 *   matched to the patient the record names, by which each server record's
 *   patient is compared with it; `None` for a record planning reads no
 *   patient of (`patientSubjectOfRecord`)
 * @param recordNamesOneOfSeveralPatients - Whether the record names one of
 *   several Patients of the import, so which is not known
 *   (`RecordKeyIndex.namesOneOfSeveralRecords`)
 */
const gradeCandidatesOfRecord = (
  { record, searchResult, serverRecordUnderDerivedId }: RecordWithCandidates.Type,
  serverPatientsMatchedToPatientOfRecord: Option.Option<readonly ResourceMatch.Type[]>,
  recordNamesOneOfSeveralPatients: boolean
): readonly ResourceMatch.Type[] =>
  gradeCandidates({
    query: MatchQuery.fromResource(IncomingResource.resourceOf(record)),
    searchResult,
    storedUnderDerivedId: serverRecordUnderDerivedId,
    storedPatientsMatchedToPatientOfQuery: serverPatientsMatchedToPatientOfRecord,
    queryNamesOneOfSeveralPatients: recordNamesOneOfSeveralPatients,
  })

/** A record that names a patient, not yet graded: graded once the records that name none are. */
interface RecordAwaitingItsPatient {
  readonly recordWithCandidates: RecordWithCandidates.Type
  readonly incomingPatientReference: ReferenceType
}

/**
 * The server Patients matched to the patient `incomingPatientReference`
 * names, each on its basis: the matches of the record of the import it
 * names, one of `recordsNamingNoPatient`; when the import holds none, the
 * matches of the external reference it is, by the identifier it names them
 * by.
 */
const serverPatientsMatchedTo = ({
  recordKeyIndex,
  recordsNamingNoPatient,
  externalReferenceTargetMatches,
  incomingPatientReference,
}: {
  readonly recordKeyIndex: RecordKeyIndex.Type
  readonly recordsNamingNoPatient: HashMap.HashMap<RecordKey.Type, RecordWithMatches.Type>
  readonly externalReferenceTargetMatches: LogicalReferenceMap.Type<readonly ResourceMatch.Type[]>
  readonly incomingPatientReference: ReferenceType
}): readonly ResourceMatch.Type[] =>
  RecordKeyIndex.recordKeyNamedBy(recordKeyIndex, incomingPatientReference).pipe(
    Option.flatMap((key) => HashMap.get(recordsNamingNoPatient, key)),
    Option.map(({ matches }) => matches),
    Option.orElse(() =>
      Option.flatMap(
        LogicalReference.tryFromReference(incomingPatientReference),
        (externalReference) =>
          LogicalReferenceMap.get(externalReferenceTargetMatches, externalReference)
      )
    ),
    Option.getOrElse(() => [])
  )

/**
 * The matches of each external reference of
 * `externalReferenceTargetCandidates`: the server resources found by
 * identifier for its target, each on what it is a match on
 * (`gradeCandidatesByIdentifier`). A logical reference carries no
 * resource and names no patient, so nothing says a match of it is another
 * entity's.
 */
const gradeExternalReferenceTargetCandidates = (
  externalReferenceTargetCandidates: LogicalReferenceMap.Type<readonly FhirResourceWithId[]>
): LogicalReferenceMap.Type<readonly ResourceMatch.Type[]> =>
  LogicalReferenceMap.map(
    externalReferenceTargetCandidates,
    (resourcesFoundByIdentifier, externalReference) =>
      gradeCandidatesByIdentifier({
        query: MatchQuery.fromLogicalReference(externalReference),
        candidatesCarryingIdentifier: resourcesFoundByIdentifier,
        storedUnderDerivedId: Option.none(),
        storedPatientsMatchedToPatientOfQuery: Option.none(),
        queryNamesOneOfSeveralPatients: false,
      })
  )

/**
 * An import as Find on server found it, with every candidate of it graded
 * once: its records with matches, in plan order
 * (`RecordWithMatches.make`), and its external references' matches. A
 * function of what Find gave alone.
 *
 * @param recordsWithCandidates - What Find candidates found for each record of the
 *   import, in plan order
 * @param recordKeyIndex - Which record of the import a reference names
 * @param externalReferenceTargetCandidates - What the server holds of the
 *   targets of the import's external references
 *
 * @remarks
 * A record that names a patient is graded knowing the server Patients
 * matched to that patient ({@link serverPatientsMatchedTo}), so the records
 * that name none are graded first, by what they and the server records say
 * alone, and the rest against them. A record that names one of several
 * Patients of the import, by a number they share and none owns, is told so
 * (`RecordKeyIndex.namesOneOfSeveralRecords`): whose it is is not known, so
 * no match of it is better than `possible`. Which records name a patient is
 * `patientSubjectOfRecord`'s to say. It reads what Find gave the record's
 * patient, never a suggestion, so no order of the records changes it.
 */
const gradeCandidatesOfImport = ({
  recordsWithCandidates,
  recordKeyIndex,
  externalReferenceTargetCandidates,
}: {
  readonly recordsWithCandidates: readonly RecordWithCandidates.Type[]
  readonly recordKeyIndex: RecordKeyIndex.Type
  readonly externalReferenceTargetCandidates: LogicalReferenceMap.Type<
    readonly FhirResourceWithId[]
  >
}): ImportAsGraded => {
  const externalReferenceTargetMatches = gradeExternalReferenceTargetCandidates(
    externalReferenceTargetCandidates
  )
  const gradedUnlessNamingPatient = recordsWithCandidates.map(
    (recordWithCandidates): Either.Either<RecordWithMatches.Type, RecordAwaitingItsPatient> =>
      Option.match(
        PatientSubject.referenceIfNamed(patientSubjectOfRecord(recordWithCandidates.record)),
        {
          onNone: () =>
            Either.right(
              RecordWithMatches.make(
                recordWithCandidates.record,
                gradeCandidatesOfRecord(recordWithCandidates, Option.none(), false)
              )
            ),
          onSome: (incomingPatientReference) =>
            Either.left({ recordWithCandidates, incomingPatientReference }),
        }
      )
  )
  const recordsNamingNoPatient = HashMap.fromIterable(
    Arr.getRights(gradedUnlessNamingPatient).map(
      (recordWithMatches) => [RecordKeyed.keyOf(recordWithMatches), recordWithMatches] as const
    )
  )
  const gradeKnowingPatient = ({
    recordWithCandidates,
    incomingPatientReference,
  }: RecordAwaitingItsPatient): RecordWithMatches.Type =>
    RecordWithMatches.make(
      recordWithCandidates.record,
      gradeCandidatesOfRecord(
        recordWithCandidates,
        Option.some(
          serverPatientsMatchedTo({
            recordKeyIndex,
            recordsNamingNoPatient,
            externalReferenceTargetMatches,
            incomingPatientReference,
          })
        ),
        RecordKeyIndex.namesOneOfSeveralRecords(recordKeyIndex, incomingPatientReference)
      )
    )
  return {
    recordsWithMatches: gradedUnlessNamingPatient.map(Either.getOrElse(gradeKnowingPatient)),
    externalReferenceTargetMatches,
  }
}

export { gradeCandidatesOfRecord, gradeCandidatesOfImport }
export type { ImportAsGraded }
