/**
 * Grade matches: every record of an import beside the server records
 * matched to it, each graded once. A record that names a patient is graded
 * knowing what was found for that patient, which says whether a server
 * record that shares its number is hers. Which record of the import a
 * reference names is known here and nowhere in the matcher
 * (`gradeMatchesFound`).
 *
 * @packageDocumentation
 */
import {
  gradeExactMatches,
  gradeMatchesFound,
  MatchQuery,
  type PatientOfQuery,
  type ResourceMatch,
} from '@wildflowerhealthio/fhir-r4/clients'
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import { LogicalReference, patientReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { HashMap, Option } from 'effect'

import {
  type ExternalReferenceTargetsFound,
  ExternalReferenceTargetMatches,
  IncomingResource,
  type RecordKey,
  RecordKeyed,
  RecordKeyIndex,
  RecordWithCandidates,
} from '../../domain/index.ts'
import { isSourceFile } from '../../formats/index.ts'
import type * as RecordsWithCandidates from './find-on-server/records-with-candidates.ts'

/** An import with every match of it graded: its records with candidates, in plan order, and its external references' matches. */
interface ImportAsGraded {
  readonly recordsWithCandidates: RecordsWithCandidates.Type
  readonly externalReferenceTargetMatches: ExternalReferenceTargetMatches.Type
}

/** The matches of each record of an import that names no patient, by the record's key. */
type MatchesOfRecordsNamingNoPatient = HashMap.HashMap<
  RecordKey.Type,
  readonly ResourceMatch.GradedMatch[]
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
 * Every server record matched to a record for which `found` was found, each
 * once, best grade first, as the matcher grades what was found for a query
 * (`gradeMatchesFound`).
 *
 * @param patientOfRecord - What is known of the patient the record names,
 *   by which a server record of another patient is told apart; `None` for a
 *   record that names no patient
 */
const gradeMatches = (
  { record, searchResult, serverRecordUnderDerivedId }: RecordWithCandidates.Found,
  patientOfRecord: Option.Option<PatientOfQuery>
): readonly ResourceMatch.GradedMatch[] =>
  gradeMatchesFound({
    query: MatchQuery.fromResource(IncomingResource.resourceOf(record)),
    searchResult,
    storedUnderDerivedId: serverRecordUnderDerivedId,
    patientOfQuery: patientOfRecord,
  })

/**
 * The reference the record of `found` names its patient by; `None` for a
 * record that names no patient, and for a source file, a DocumentReference
 * holding the import's own copy of a picked file: its type can be a
 * patient's record, but it is no one's.
 */
const patientReferenceIfNamed = ({
  record,
}: RecordWithCandidates.Found): Option.Option<ReferenceType> => {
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
): readonly ResourceMatch.GradedMatch[] =>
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
 * The matches of each external reference of `externalReferenceTargetsFound`,
 * graded: the server resources found exactly for its target, each on what
 * it is a match on (`gradeExactMatches`). A logical reference carries no
 * resource and names no patient, so nothing tells a match of it apart.
 */
const gradeExternalReferenceTargetMatches = (
  externalReferenceTargetsFound: ExternalReferenceTargetsFound.Type
): ExternalReferenceTargetMatches.Type =>
  ExternalReferenceTargetMatches.fromEntries(
    externalReferenceTargetsFound.map(
      ([externalReference, resourcesFoundByIdentifier]) =>
        [
          externalReference,
          gradeExactMatches({
            query: MatchQuery.fromLogicalReference(externalReference),
            exactMatches: resourcesFoundByIdentifier,
            storedUnderDerivedId: Option.none(),
            patientOfQuery: Option.none(),
          }),
        ] as const
    )
  )

/**
 * An import as Find on server found it, with every match of it graded once:
 * its records with candidates, in plan order, each record beside what was
 * found for it, its matches and its id if saved as new
 * (`RecordWithCandidates.make`); and its external references' matches.
 *
 * @param mintId - Draws the id of each record a server record sits under
 *   the provisional id of, in plan order; `ProvisionalId.randomResourceId` outside tests
 * @param recordsFound - What Find candidates found for each record of the
 *   import, in plan order
 * @param recordKeyIndex - Which record of the import a reference names
 * @param externalReferenceTargetsFound - What the server holds of the
 *   targets of the import's external references
 *
 * @remarks
 * It grades in two passes, since one depends on the other. First, what no
 * patient is needed to grade ({@link MatchesGradedFirst}): each record that
 * names no patient, by what it and the server records say alone, and each
 * external reference ({@link gradeExternalReferenceTargetMatches}). Then each
 * record that names a patient, knowing what the import knows of that
 * patient (`PatientOfQuery`): the server Patients matched to her
 * ({@link serverPatientsMatchedTo}). It reads what Find gave the record's
 * patient, never a suggestion, so no order of the records changes it.
 */
const gradeMatchesOfImport = (
  mintId: () => string,
  {
    recordsFound,
    recordKeyIndex,
    externalReferenceTargetsFound,
  }: {
    readonly recordsFound: readonly RecordWithCandidates.Found[]
    readonly recordKeyIndex: RecordKeyIndex.Type
    readonly externalReferenceTargetsFound: ExternalReferenceTargetsFound.Type
  }
): ImportAsGraded => {
  const gradedFirst: MatchesGradedFirst = {
    matchesOfRecordsNamingNoPatient: HashMap.fromIterable(
      recordsFound
        .filter((found) => Option.isNone(patientReferenceIfNamed(found)))
        .map(
          (found) => [RecordKeyed.keyOf(found.record), gradeMatches(found, Option.none())] as const
        )
    ),
    externalReferenceTargetMatches: gradeExternalReferenceTargetMatches(
      externalReferenceTargetsFound
    ),
  }
  const gradeKnowingPatient = (
    found: RecordWithCandidates.Found
  ): readonly ResourceMatch.GradedMatch[] =>
    gradeMatches(
      found,
      Option.map(patientReferenceIfNamed(found), (incomingPatientReference) => ({
        matches: serverPatientsMatchedTo(recordKeyIndex, gradedFirst, incomingPatientReference),
      }))
    )
  return {
    recordsWithCandidates: recordsFound.map((found) =>
      RecordWithCandidates.make(
        mintId,
        found,
        HashMap.get(
          gradedFirst.matchesOfRecordsNamingNoPatient,
          RecordKeyed.keyOf(found.record)
        ).pipe(Option.getOrElse(() => gradeKnowingPatient(found)))
      )
    ),
    externalReferenceTargetMatches: gradedFirst.externalReferenceTargetMatches,
  }
}

export { gradeMatches, gradeMatchesOfImport }
export type { ImportAsGraded }
