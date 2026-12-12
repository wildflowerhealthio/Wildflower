/**
 * Candidate queries: what Find candidates asks the server about an import's
 * records, each question beside the record that asks it.
 *
 * @packageDocumentation
 */
import type { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import { Array as Arr, type Option } from 'effect'

import type { IncomingRecord } from '../../../domain/index.ts'

/** What Find candidates asks the server about one incoming record. */
interface RecordQuery {
  readonly record: IncomingRecord.Type
  /** The search for the record, by its resource. */
  readonly search: MatchQuery.Type
  /** The literal reference of its derived provisional id, read in case a server record sits there; `None` when its id is minted. */
  readonly derivedLiteralReference: Option.Option<string>
}

/** One query per incoming record, in plan order. */
type Type = readonly RecordQuery[]

/** The query of `record`: its `search`, and the literal reference to read for it, `derivedLiteralReference`. */
const makeRecordQuery = ({
  record,
  search,
  derivedLiteralReference,
}: RecordQuery): RecordQuery => ({ record, search, derivedLiteralReference })

/** Every literal reference `queries` asks to have read: those of the records with a derived id, in record order. */
const derivedLiteralReferencesOf = (queries: Type): readonly string[] =>
  Arr.getSomes(queries.map(({ derivedLiteralReference }) => derivedLiteralReference))

export { derivedLiteralReferencesOf, makeRecordQuery }
export type { RecordQuery, Type }
