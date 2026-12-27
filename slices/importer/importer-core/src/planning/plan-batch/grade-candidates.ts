/**
 * Grade: every candidate of an import made a match, once. It gives each
 * record of the import beside the server records matched to it. A record that names a patient is graded
 * knowing what was found for that patient, which says whether a server
 * record that shares its number is hers. Which record of the import a
 * reference names is known here and nowhere in the matcher
 * (`gradeCandidates`).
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
import { LogicalReference, patientReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { HashMap, Option } from 'effect'

import {
  type ExternalReferenceTargetCandidates,
  ExternalReferenceTargetMatches,
  IncomingResource,
  type RecordKey,
  RecordKeyed,
  RecordKeyIndex,
  type RecordWithCandidates,
  RecordWithMatches,
} from '../../domain/index.ts'
import { isSourceFile } from '../../formats/index.ts'

/** An import with every match of it graded: its records with matches, in plan order, and its external references' matches. */
interface ImportAsGraded {
  readonly recordsWithMatches: readonly RecordWithMatches.Type[]
  readonly externalReferenceTargetMatches: ExternalReferenceTargetMatches.Type
}

/** The matches of each record of an import that names no patient, by the record's key. */
type MatchesOfRecordsNamingNoPatient = HashMap.HashMap<
  RecordKey.Type,
  readonly ResourceMatch.Type[]
>

/**
 * What an import's first grading pass gives, which no patient is needed to
 * grade, and the second reads a record's patient from.
 */
interface MatchesGradedFirst {
  readonly matchesOfRecordsNamingNoPatient: MatchesOfRecordsNamingNoPatient
  readonly externalReferenceTargetMatches: ExternalReferenceTargetMatches.Type
}

/**
 * Every server record matched to the record of `recordWithCandidates`, each
 * once, best grade first, as the matcher grades what was found for a query
 * (`gradeCandidates`).
 *
 * @param serverPatientsMatchedToPatientOfRecord - The server Patients
 *   matched to the patient the record names, by which a server record of
 *   another patient is told apart; `None` for a record that names no
 *   patient, and for a source file
 */
const gradeCandidatesOfRecord = (
  { record, searchResult, serverRecordUnderDerivedId }: RecordWithCandidates.Type,
  serverPatientsMatchedToPatientOfRecord: Option.Option<readonly ResourceMatch.Type[]>
): readonly ResourceMatch.Type[] =>
  gradeCandidates({
    query: MatchQuery.fromResource(IncomingResource.resourceOf(record)),
    searchResult,
    storedUnderDerivedId: serverRecordUnderDerivedId,
    storedPatientsMatchedToPatientOfQuery: serverPatientsMatchedToPatientOfRecord,
  })

/**
 * The reference a record names its patient by, when a server record that
 * matches it is to be told apart by its patient; `None` for a record that
 * names no patient, and for a source file, whatever subject it carries.
 *
 * @remarks
 * A source file is the document holding one picked file, and it can be
 * about a patient: DICOM's names the study's. It is matched by the id
 * derived from its bytes and name, never by a number a source could reuse
 * for someone else, so the server document under that id holds the same
 * file, and there is nothing to tell apart.
 */
const patientReferenceIfNamed = ({
  record,
}: RecordWithCandidates.Type): Option.Option<ReferenceType> => {
  const incomingResource = IncomingResource.resourceOf(record)
  return isSourceFile(incomingResource) ? Option.none() : patientReferenceOf(incomingResource)
}

/**
 * The server Patients matched to the patient `incomingPatientReference`
 * names, each on its basis: the matches of the record of the import it
 * names, a record that names no patient itself; when the import holds none,
 * the matches of the external reference it is, by the identifier it names
 * them by.
 */
const serverPatientsMatchedTo = (
  recordKeyIndex: RecordKeyIndex.Type,
  { matchesOfRecordsNamingNoPatient, externalReferenceTargetMatches }: MatchesGradedFirst,
  incomingPatientReference: ReferenceType
): readonly ResourceMatch.Type[] =>
  RecordKeyIndex.recordKeyNamedBy(recordKeyIndex, incomingPatientReference).pipe(
    Option.flatMap((key) => HashMap.get(matchesOfRecordsNamingNoPatient, key)),
    Option.orElse(() =>
      Option.map(LogicalReference.tryFromReference(incomingPatientReference), (externalReference) =>
        ExternalReferenceTargetMatches.matchesOf(externalReferenceTargetMatches, externalReference)
      )
    ),
    Option.getOrElse(() => [])
  )

/**
 * The matches of each external reference of
 * `externalReferenceTargetCandidates`: the server resources found by
 * identifier for its target, each on what it is a match on
 * (`gradeCandidatesByIdentifier`). A logical reference carries no
 * resource and names no patient, so nothing tells a match of it apart.
 */
const gradeExternalReferenceTargetCandidates = (
  externalReferenceTargetCandidates: ExternalReferenceTargetCandidates.Type
): ExternalReferenceTargetMatches.Type =>
  ExternalReferenceTargetMatches.fromEntries(
    externalReferenceTargetCandidates.map(
      ([externalReference, resourcesFoundByIdentifier]) =>
        [
          externalReference,
          gradeCandidatesByIdentifier({
            query: MatchQuery.fromLogicalReference(externalReference),
            candidatesCarryingIdentifier: resourcesFoundByIdentifier,
            storedUnderDerivedId: Option.none(),
            storedPatientsMatchedToPatientOfQuery: Option.none(),
          }),
        ] as const
    )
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
 * It grades in two passes, since one depends on the other. First, what no
 * patient is needed to grade ({@link MatchesGradedFirst}): each record that
 * names no patient, by what it and the server records say alone, and each
 * external reference ({@link gradeExternalReferenceTargetCandidates}). Then each
 * record that names a patient, knowing the server Patients matched to
 * that patient ({@link serverPatientsMatchedTo}). It reads what Find gave
 * the record's patient, never a suggestion, so no order of the records
 * changes it.
 */
const gradeCandidatesOfImport = ({
  recordsWithCandidates,
  recordKeyIndex,
  externalReferenceTargetCandidates,
}: {
  readonly recordsWithCandidates: readonly RecordWithCandidates.Type[]
  readonly recordKeyIndex: RecordKeyIndex.Type
  readonly externalReferenceTargetCandidates: ExternalReferenceTargetCandidates.Type
}): ImportAsGraded => {
  const gradedFirst: MatchesGradedFirst = {
    matchesOfRecordsNamingNoPatient: HashMap.fromIterable(
      recordsWithCandidates
        .filter((recordWithCandidates) =>
          Option.isNone(patientReferenceIfNamed(recordWithCandidates))
        )
        .map(
          (recordWithCandidates) =>
            [
              RecordKeyed.keyOf(recordWithCandidates.record),
              gradeCandidatesOfRecord(recordWithCandidates, Option.none()),
            ] as const
        )
    ),
    externalReferenceTargetMatches: gradeExternalReferenceTargetCandidates(
      externalReferenceTargetCandidates
    ),
  }
  const gradeKnowingPatient = (
    recordWithCandidates: RecordWithCandidates.Type
  ): readonly ResourceMatch.Type[] =>
    gradeCandidatesOfRecord(
      recordWithCandidates,
      Option.map(patientReferenceIfNamed(recordWithCandidates), (incomingPatientReference) =>
        serverPatientsMatchedTo(recordKeyIndex, gradedFirst, incomingPatientReference)
      )
    )
  return {
    recordsWithMatches: recordsWithCandidates.map((recordWithCandidates) =>
      RecordWithMatches.make(
        recordWithCandidates.record,
        HashMap.get(
          gradedFirst.matchesOfRecordsNamingNoPatient,
          RecordKeyed.keyOf(recordWithCandidates.record)
        ).pipe(Option.getOrElse(() => gradeKnowingPatient(recordWithCandidates)))
      )
    ),
    externalReferenceTargetMatches: gradedFirst.externalReferenceTargetMatches,
  }
}

export { gradeCandidatesOfRecord, gradeCandidatesOfImport }
export type { ImportAsGraded }
