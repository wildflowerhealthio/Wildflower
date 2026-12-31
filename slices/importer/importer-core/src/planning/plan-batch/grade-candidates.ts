/**
 * Grade: every candidate of an import made a match, once, and its Patients
 * and Practitioners graded against each other. It gives each record of the
 * import beside the server records and the other incoming records matched to
 * it. A record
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
  matchingPairsAmong,
  MatchQuery,
  PatientOfQuery,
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
  FileSetMember,
  LogicalReferenceMap,
  IncomingRecord,
  IncomingResource,
  type RecordKey,
  RecordKeyed,
  RecordKeyIndex,
  RecordReferences,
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
 * @param patientOfRecord - What the import knows of the patient the record
 *   names ({@link patientOfRecordNamedBy}), by which each server record's
 *   patient is compared with it; `NotCompared` for a record planning reads
 *   no patient of (`patientSubjectOfRecord`)
 */
const gradeCandidatesOfRecord = (
  { record, searchResult, serverRecordUnderDerivedId }: RecordWithCandidates.Type,
  patientOfRecord: PatientOfQuery.Type
): readonly ResourceMatch.Type[] =>
  gradeCandidates({
    query: MatchQuery.fromResource(IncomingResource.resourceOf(record)),
    searchResult,
    storedUnderDerivedId: serverRecordUnderDerivedId,
    patientOfQuery: patientOfRecord,
  })

/** A record that names a patient, not yet graded: graded once the records that name none are. */
interface RecordAwaitingItsPatient {
  readonly recordWithCandidates: RecordWithCandidates.Type
  readonly incomingPatientReference: ReferenceType
}

/** What the import knows a record's patient by: which records its references name, what is matched to each, and the reference `record` names its patient by. */
interface PatientNamedByRecord {
  readonly recordKeyIndex: RecordKeyIndex.Type
  readonly recordsNamingNoPatient: HashMap.HashMap<RecordKey.Type, RecordWithMatches.Type>
  readonly externalReferenceTargetMatches: LogicalReferenceMap.Type<readonly ResourceMatch.Type[]>
  readonly record: IncomingRecord.Type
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
  record,
  incomingPatientReference,
}: PatientNamedByRecord): readonly ResourceMatch.Type[] =>
  RecordKeyIndex.recordKeyNamedBy(
    recordKeyIndex,
    Option.some(record),
    incomingPatientReference
  ).pipe(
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
 * What the import knows of the patient `incomingPatientReference` names
 * (`PatientOfQuery`): `OneOfSeveral` when it names one of several Patients
 * of the import, by a number they share, and the record's own file set does
 * not say which (`RecordKeyIndex.namesOneOfSeveralRecords`), so which is not known; else
 * `MatchedTo` the server Patients matched to the one it names
 * ({@link serverPatientsMatchedTo}).
 */
const patientOfRecordNamedBy = (given: PatientNamedByRecord): PatientOfQuery.Type =>
  RecordKeyIndex.namesOneOfSeveralRecords(
    given.recordKeyIndex,
    Option.some(given.record),
    given.incomingPatientReference
  )
    ? PatientOfQuery.OneOfSeveral()
    : PatientOfQuery.MatchedTo({ storedPatients: serverPatientsMatchedTo(given) })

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
        patientOfQuery: PatientOfQuery.NotCompared(),
      })
  )

/**
 * The matches of each of `records` among the others, by the record's key,
 * best grade first, those of one grade in merge order
 * (`IncomingRecord.inMergeOrder`): each pair the matcher finds
 * (`matchingPairsAmong`), written on both its records. A record that matches
 * none is absent.
 *
 * @remarks
 * A record is compared though the server holds a match of it. It reads the
 * records alone, so no order of the files changes who matches whom or how
 * surely.
 */
const gradeIncomingRecordsAgainstEachOther = (
  records: readonly IncomingRecord.Type[]
): HashMap.HashMap<RecordKey.Type, readonly RecordWithMatches.MatchWithIncomingRecord[]> => {
  const matchesOfEachRecord = matchingPairsAmong(
    IncomingRecord.inMergeOrder(records),
    IncomingResource.resourceOf
  ).flatMap(({ pair: [first, second], basis }) => {
    const [firstKey, secondKey] = [RecordKeyed.keyOf(first), RecordKeyed.keyOf(second)]
    return [
      { ofRecord: firstKey, match: { incomingRecord: secondKey, basis } },
      { ofRecord: secondKey, match: { incomingRecord: firstKey, basis } },
    ]
  })
  return RecordWithMatches.byRecordBestGradeFirst(matchesOfEachRecord)
}

/**
 * An import as Find on server found it, with every candidate of it graded
 * once: its records with matches, in plan order
 * (`RecordWithMatches.make`), and its external references' matches. A
 * function of what Find gave alone.
 *
 * @param recordsWithCandidates - What Find candidates found for each record of the
 *   import, in plan order
 * @param recordReferences - Which record of the import a reference names, and
 *   which records any names
 * @param externalReferenceTargetCandidates - What the server holds of the
 *   targets of the import's external references
 *
 * @remarks
 * A record that names a patient is graded knowing what the import knows of
 * that patient ({@link patientOfRecordNamedBy}): the server Patients
 * matched to them, so the records that name none are graded first, by what
 * they and the server records say alone, and the rest against them; or
 * that the record names one of several Patients of the import, so whose it
 * is is not known and no match of it is better than `possible`. Which records name a patient is
 * `patientSubjectOfRecord`'s to say. It reads what Find gave the record's
 * patient, never a suggestion, so no order of the records changes it.
 *
 * The records that name no patient are graded against each other too
 * ({@link gradeIncomingRecordsAgainstEachOther}), but for an implied record
 * nothing names: it is written nowhere, so who it is is no question. A reference by a number
 * several of the import's Patients carry still names one of several, though
 * they match: nobody has said yet that they are one.
 */
const gradeCandidatesOfImport = ({
  recordsWithCandidates,
  recordReferences,
  externalReferenceTargetCandidates,
}: {
  readonly recordsWithCandidates: readonly RecordWithCandidates.Type[]
  readonly recordReferences: RecordReferences.Type
  readonly externalReferenceTargetCandidates: LogicalReferenceMap.Type<
    readonly FhirResourceWithId[]
  >
}): ImportAsGraded => {
  const externalReferenceTargetMatches = gradeExternalReferenceTargetCandidates(
    externalReferenceTargetCandidates
  )
  const unlessNamingPatient = recordsWithCandidates.map(
    (recordWithCandidates): Either.Either<RecordWithCandidates.Type, RecordAwaitingItsPatient> =>
      Option.match(
        PatientSubject.referenceIfNamed(patientSubjectOfRecord(recordWithCandidates.record)),
        {
          onNone: () => Either.right(recordWithCandidates),
          onSome: (incomingPatientReference) =>
            Either.left({ recordWithCandidates, incomingPatientReference }),
        }
      )
  )
  const matchesWithIncomingRecordsByKey = gradeIncomingRecordsAgainstEachOther(
    Arr.getRights(unlessNamingPatient)
      .map(({ record }) => record)
      .filter(
        (record) =>
          !FileSetMember.isImplied(record) ||
          RecordReferences.isReferenced(recordReferences, RecordKeyed.keyOf(record))
      )
  )
  const gradedUnlessNamingPatient = unlessNamingPatient.map(
    Either.map((recordWithCandidates) =>
      RecordWithMatches.make({
        record: recordWithCandidates.record,
        matches: gradeCandidatesOfRecord(recordWithCandidates, PatientOfQuery.NotCompared()),
        matchesWithIncomingRecords: HashMap.get(
          matchesWithIncomingRecordsByKey,
          RecordKeyed.keyOf(recordWithCandidates.record)
        ).pipe(Option.getOrElse(() => [])),
      })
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
    RecordWithMatches.make({
      record: recordWithCandidates.record,
      matches: gradeCandidatesOfRecord(
        recordWithCandidates,
        patientOfRecordNamedBy({
          recordKeyIndex: recordReferences.recordKeyIndex,
          recordsNamingNoPatient,
          externalReferenceTargetMatches,
          record: recordWithCandidates.record,
          incomingPatientReference,
        })
      ),
      matchesWithIncomingRecords: [],
    })
  return {
    recordsWithMatches: gradedUnlessNamingPatient.map(Either.getOrElse(gradeKnowingPatient)),
    externalReferenceTargetMatches,
  }
}

export { gradeCandidatesOfRecord, gradeCandidatesOfImport }
export type { ImportAsGraded }
