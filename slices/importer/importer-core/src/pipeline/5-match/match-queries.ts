/**
 * Match queries: what Match asks the server about an import, each question
 * beside the record or the external reference that asks it.
 *
 * @packageDocumentation
 */
import type { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import type { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, type Option } from 'effect'

import type * as IncomingRecord from '../4-group/incoming-record.ts'

/** What Match asks the server about one incoming record. */
interface RecordQuery {
  readonly record: IncomingRecord.Type
  /** The search for the record, by its resource. */
  readonly search: MatchQuery.Type
  /** The literal reference of its derived provisional id, read in case a server record sits there; `None` when its id is minted. */
  readonly derivedIdRead: Option.Option<string>
}

/** What Match asks the server about one external reference: the search for its target. */
interface ExternalReferenceQuery {
  readonly externalReference: LogicalReference.Type
  readonly search: MatchQuery.Type
}

/** One query per incoming record, in plan order, and one per external reference, in its order. */
interface Type {
  readonly records: readonly RecordQuery[]
  readonly externalReferences: readonly ExternalReferenceQuery[]
}

/** The query of `record`: its `search` and the read of its derived id, `derivedIdRead`. */
const makeRecordQuery = ({ record, search, derivedIdRead }: RecordQuery): RecordQuery => ({
  record,
  search,
  derivedIdRead,
})

/** The query of `externalReference`: the `search` for its target. */
const makeExternalReferenceQuery = ({
  externalReference,
  search,
}: ExternalReferenceQuery): ExternalReferenceQuery => ({ externalReference, search })

/** The queries of an import: its `records`' and its `externalReferences`'. */
const make = ({ records, externalReferences }: Type): Type => ({ records, externalReferences })

/** Every search of `queries`, the records' first, then the external references'. */
const searchesOf = (queries: Type): readonly MatchQuery.Type[] => [
  ...queries.records.map(({ search }) => search),
  ...queries.externalReferences.map(({ search }) => search),
]

/** Every read of `queries`: the derived ids of the records that have one, in record order. */
const derivedIdReadsOf = (queries: Type): readonly string[] =>
  Arr.getSomes(queries.records.map(({ derivedIdRead }) => derivedIdRead))

export { derivedIdReadsOf, make, makeExternalReferenceQuery, makeRecordQuery, searchesOf }
export type { RecordQuery, Type }
