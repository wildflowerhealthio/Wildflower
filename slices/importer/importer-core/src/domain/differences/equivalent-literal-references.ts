/**
 * The equivalent literal references of an import: which literal
 * references compare as equal because they name the same record of it
 * (`EquivalentLiteralReferences` of `fhir-r4`), made from the claims of
 * its records.
 *
 * @remarks
 * Say the import holds Tyra as `Patient/shoppers-123` and the server holds
 * her as `Patient/p-7`. An incoming weight names the first and the stored
 * weight names the second. Tyra's record claims both literals, so the two
 * are equivalent and the weights' patient is no difference.
 *
 * @packageDocumentation
 */
import { MatchGrade, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  EquivalentLiteralReferences,
  LiteralReferenceClaim,
  literalReferenceOf,
} from '@wildflowerhealthio/fhir-r4/resources'

import type * as RecordWithMatches from '../candidates/record-with-matches.ts'
import * as IncomingRecord from '../records/incoming-record.ts'

/** The equivalent literal references of an import ({@link make}). */
type Type = EquivalentLiteralReferences.Type

/**
 * The claims of one record: each literal that names it, beside the key
 * every claim to it shares, its provisional literal
 * (`IncomingRecord.provisionalLiteralOf`). The literals are its
 * provisional literals, and the literal of each of its matches presumed to
 * be of the same entity (`MatchGrade.isPresumedMatch`).
 */
const claimsOf = ({
  record,
  matches,
}: RecordWithMatches.Type): readonly LiteralReferenceClaim.Type[] => {
  const keyOfNamed = IncomingRecord.provisionalLiteralOf(record)
  return [
    ...record.provisionalLiterals,
    ...matches
      .filter((match) => MatchGrade.isPresumedMatch(ResourceMatch.gradeOf(match)))
      .map(({ resource }) => literalReferenceOf(resource)),
  ].map((literal) => LiteralReferenceClaim.make({ literal, keyOfNamed }))
}

/**
 * The equivalent literal references of `recordsWithMatches`: two literals
 * are equivalent when one record, and no other, claims both
 * ({@link claimsOf}).
 *
 * @remarks
 * A record is named by each of its provisional literals
 * (`IncomingRecord.Type`'s `provisionalLiterals`, how a format's hooks name
 * it in each file set that brought it; a record keyed by its source URL has
 * one per file set)
 * and by the literal of each of its matches graded `certain` or `probable`,
 * however it was found: the grade the matcher takes a stored Patient to be
 * a record's patient on (`MatchBasis.evidenceOfDifferentEntitiesOf`), so a reference to
 * one is no difference from a reference to the record. A `possible` match
 * names another thing until the reviewer says otherwise, a stranger's
 * record under a shared number among them. A literal two records claim,
 * as when two incoming Patients are both matched to one server Patient, is
 * equivalent to nothing: a reference to it compares as written.
 */
const make = (recordsWithMatches: readonly RecordWithMatches.Type[]): Type =>
  EquivalentLiteralReferences.make(recordsWithMatches.flatMap(claimsOf))

export { make }
export type { Type }
