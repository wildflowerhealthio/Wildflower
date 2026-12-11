/**
 * Candidate queries: what Find candidates asks the server about an import,
 * each question beside the record or the external reference that asks it.
 *
 * @packageDocumentation
 */
import type { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import type { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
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

/** What Find candidates asks the server about one external reference: the search for its target. */
interface ExternalReferenceQuery {
  readonly externalReference: LogicalReference.Type
  readonly search: MatchQuery.Type
}

/** One query per incoming record, in plan order, and one per external reference, in its order. */
interface Type {
  readonly records: readonly RecordQuery[]
  readonly externalReferences: readonly ExternalReferenceQuery[]
}

/** The query of `record`: its `search`, and the literal reference to read for it, `derivedLiteralReference`. */
const makeRecordQuery = ({
  record,
  search,
  derivedLiteralReference,
}: RecordQuery): RecordQuery => ({ record, search, derivedLiteralReference })

/** The query of `externalReference`: the `search` for its target. */
const makeExternalReferenceQuery = ({
  externalReference,
  search,
}: ExternalReferenceQuery): ExternalReferenceQuery => ({ externalReference, search })

/** The queries of an import: its `records`' and its `externalReferences`'. */
const make = ({ records, externalReferences }: Type): Type => ({ records, externalReferences })

/** One list for the records' queries and one for the external references', each in its queries' order. */
interface Searches<A> {
  readonly records: readonly A[]
  readonly externalReferences: readonly A[]
}

/** The searches of `queries`: the records' and the external references', each in its queries' order. */
const searchesOf = (queries: Type): Searches<MatchQuery.Type> => ({
  records: queries.records.map(({ search }) => search),
  externalReferences: queries.externalReferences.map(({ search }) => search),
})

/** Every literal reference `queries` asks to have read: those of the records with a derived id, in record order. */
const derivedLiteralReferencesOf = (queries: Type): readonly string[] =>
  Arr.getSomes(queries.records.map(({ derivedLiteralReference }) => derivedLiteralReference))

export { derivedLiteralReferencesOf, make, makeExternalReferenceQuery, makeRecordQuery, searchesOf }
export type { Searches, Type }
