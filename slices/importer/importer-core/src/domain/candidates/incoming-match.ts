/**
 * An incoming match: another record of the import that is, or may be, about
 * the same person, as `ResourceMatch.GradedMatch` is a stored resource that
 * may be.
 *
 * @packageDocumentation
 */
import type { MatchGrade } from '@wildflowerhealthio/fhir-r4/clients'

import type * as RecordKey from '../records/record-key.ts'

/**
 * Another record of the import a record matches, by its key, and its grade:
 * `certain` when the two share an identifier, else what the server matcher's
 * name rule gives (`ResourceMatch.nameGradeBetween`).
 *
 * @remarks
 * It names the other record, not what that one goes into: that follows the
 * other record's choice.
 */
interface Type {
  readonly key: RecordKey.Type
  readonly grade: MatchGrade.Type
}

export type { Type }
