/**
 * The equivalent literal references of an import: the literal references
 * that name one record of it (`EquivalentLiteralReferences` of `fhir-r4`),
 * made from what its records with candidates claim.
 *
 * @packageDocumentation
 */
import {
  EquivalentLiteralReferences,
  literalReferenceOf,
} from '@wildflowerhealthio/fhir-r4/resources'

import * as RecordWithCandidates from '../candidates/record-with-candidates.ts'
import * as IncomingRecord from '../records/incoming-record.ts'

/** The equivalent literal references of an import ({@link make}). */
type Type = EquivalentLiteralReferences.Type

/** What a record's claims are read from: its record and its identity matches (`RecordWithCandidates.identityMatchesOf`). */
type ClaimingRecord = Pick<RecordWithCandidates.Parts, 'record' | 'gradedIdentityMatches'>

/**
 * Every claim `recordWithCandidates` makes, each under its record's
 * provisional literal (`IncomingRecord.provisionalLiteralOf`): each of its
 * provisional literals and each of its identity matches' literals names its
 * record.
 */
const claimsOf = (
  recordWithCandidates: ClaimingRecord
): readonly EquivalentLiteralReferences.Claim[] => {
  const provisionalLiteral = IncomingRecord.provisionalLiteralOf(recordWithCandidates.record)
  return [
    ...recordWithCandidates.record.provisionalLiterals,
    ...RecordWithCandidates.identityMatchesOf(recordWithCandidates).map(literalReferenceOf),
  ].map((literal) => [literal, provisionalLiteral])
}

/**
 * The equivalent literal references of `recordsWithCandidates`, each record
 * named by its file-set records and its identity matches.
 *
 * @remarks
 * A record is named by each of its provisional literals
 * (`IncomingRecord.Type`'s `provisionalLiterals`, how a format's hooks name
 * it in each file set that brought it; a record keyed by its source URL has
 * one per file set)
 * and by the literal of each of its identity matches
 * (`RecordWithCandidates.identityMatchesOf`), a stranger's among them:
 * `DifferencesMemo.differencesFromAnotherPatient` tells those apart. Records under one
 * provisional literal share a set. A literal two sets would claim is in
 * neither, so no two sets overlap.
 */
const make = (recordsWithCandidates: readonly ClaimingRecord[]): Type =>
  EquivalentLiteralReferences.make(recordsWithCandidates.flatMap(claimsOf))

export { make }
export type { ClaimingRecord, Type }
