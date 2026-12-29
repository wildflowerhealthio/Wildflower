/**
 * SKETCH (#1470). An incoming match: another person of the import matched to
 * one of its people, as `ResourceMatch.Type` is a stored resource matched to
 * it.
 *
 * @packageDocumentation
 */
import type { MatchBasis } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import type { Option } from 'effect'

import type * as RecordKey from '../records/record-key.ts'

/**
 * Another person of the import, by its record's key, and what the two are a
 * match on, which gives the grade (`MatchBasis.gradeOf`).
 *
 * @remarks
 * `ByIdentifier` for two of one `IdentifierGroup`, whether or not the two
 * share an identifier themselves. Its evidence is the group's, and its
 * `recordsWithIdentifier` is 1: several server records under one number
 * leave it unclear which is meant, while several records of one import
 * under one number are what one person's files look like.
 */
interface Type {
  readonly key: RecordKey.Type
  readonly basis: MatchBasis.Type
  /** The other's certain match on the server, which is where it goes unless the reviewer says otherwise; `None` when it has none. */
  readonly certainMatchOfOther: Option.Option<FhirResourceWithId>
}

export type { Type }
