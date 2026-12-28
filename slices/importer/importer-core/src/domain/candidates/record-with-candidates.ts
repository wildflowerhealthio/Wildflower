/**
 * A record with candidates: an incoming record beside the server records
 * Find candidates found that may be of the same entity, before the import
 * grades any of them.
 *
 * @remarks
 * A candidate is a server record that may be of the same entity as the
 * record; a match is a candidate once graded (`RecordWithMatches.Type`).
 * Planning grades a record's candidates once (`gradeCandidatesOfImport`), and
 * nothing after reads them.
 *
 * @packageDocumentation
 */
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'

import type * as IncomingRecord from '../records/incoming-record.ts'

/**
 * What Find candidates found for one record.
 *
 * @remarks
 * `searchResult` is what `ResourceMatch.search` found for it: exact matches
 * by identifier, fuzzy matches by name, both, or nothing.
 * `serverRecordUnderDerivedId` is read for every record whose provisional id
 * is derived (`ProvisionalId.Derived`), whatever was found for it by
 * identifier; `None` when its id is minted or the server holds nothing there.
 */
interface Type {
  readonly record: IncomingRecord.Type
  readonly searchResult: ResourceMatch.SearchResult
  readonly serverRecordUnderDerivedId: Option.Option<FhirResourceWithId>
}

/** `record` beside what Find candidates found for it: the fields of {@link Type}. */
const make = (parts: Type): Type => parts

/** `record` with nothing found: nothing by search, and nothing under its derived id. */
const nothingFound = (record: IncomingRecord.Type): Type =>
  make({
    record,
    searchResult: ResourceMatch.NothingFound(),
    serverRecordUnderDerivedId: Option.none(),
  })

export { make, nothingFound }
export type { Type }
