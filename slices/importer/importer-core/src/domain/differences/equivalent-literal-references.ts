/**
 * The equivalent literal references of an import: the literal references
 * that name one record of it (`EquivalentLiteralReferences` of `fhir-r4`),
 * made from what its records with candidates claim.
 *
 * @packageDocumentation
 */
import { MatchGrade, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  EquivalentLiteralReferences,
  literalReferenceOf,
} from '@wildflowerhealthio/fhir-r4/resources'

import type * as RecordWithCandidates from '../candidates/record-with-candidates.ts'
import * as IncomingRecord from '../records/incoming-record.ts'

/** The equivalent literal references of an import ({@link make}). */
type Type = EquivalentLiteralReferences.Type

/** What a record's claims are read from: the record and its matches. */
type ClaimingRecord = Pick<RecordWithCandidates.Parts, 'record' | 'matches'>

/**
 * Every claim `recordWithCandidates` makes, each under its record's
 * provisional literal (`IncomingRecord.provisionalLiteralOf`): each of its
 * provisional literals, and the literal of each of its matches presumed to
 * be of the same entity (`MatchGrade.isPresumedMatch`), names its record.
 */
const claimsOf = ({
  record,
  matches,
}: ClaimingRecord): readonly EquivalentLiteralReferences.Claim[] => {
  const provisionalLiteral = IncomingRecord.provisionalLiteralOf(record)
  return [
    ...record.provisionalLiterals,
    ...matches
      .filter((match) => MatchGrade.isPresumedMatch(ResourceMatch.gradeOf(match)))
      .map(({ resource }) => literalReferenceOf(resource)),
  ].map((literal) => [literal, provisionalLiteral])
}

/**
 * The equivalent literal references of `recordsWithCandidates`, each record
 * named by its file-set records and by the server records presumed to be
 * of the same entity.
 *
 * @remarks
 * A record is named by each of its provisional literals
 * (`IncomingRecord.Type`'s `provisionalLiterals`, how a format's hooks name
 * it in each file set that brought it; a record keyed by its source URL has
 * one per file set)
 * and by the literal of each of its matches graded `certain` or `probable`,
 * however it was found: the grade the matcher takes a stored Patient to be
 * a record's patient on (`areRecordsOfDifferentPatients`), so a reference to
 * one is no difference from a reference to the record. A `possible` match
 * names another thing until the reviewer says otherwise, a stranger's
 * record under a shared number among them. Records under one provisional
 * literal share a set. A literal two sets would claim is in neither, so no
 * two sets overlap.
 */
const make = (recordsWithCandidates: readonly ClaimingRecord[]): Type =>
  EquivalentLiteralReferences.make(recordsWithCandidates.flatMap(claimsOf))

export { make }
export type { ClaimingRecord, Type }
