/**
 * Candidate answers: what a `FindCandidates.Type` found for an import's candidate
 * queries, one answer per record query, in the queries' order.
 *
 * @packageDocumentation
 */
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'

import type * as CandidateQueries from './candidate-queries.ts'

/** What was found for one record query. */
interface RecordAnswer {
  /** What its search found: exact matches, fuzzy matches, or nothing. */
  readonly searchResult: ResourceMatch.SearchResult
  /** The server record its derived id's read found; `None` when its id is minted or the server holds nothing there. */
  readonly serverRecordUnderDerivedId: Option.Option<FhirResourceWithId>
}

/** One answer per record query, in the queries' order (`CandidateQueries.Type`). */
type Type = readonly RecordAnswer[]

/** The answer to a record query: its `searchResult` and what its derived id's read found, `serverRecordUnderDerivedId`. */
const makeRecordAnswer = ({
  searchResult,
  serverRecordUnderDerivedId,
}: RecordAnswer): RecordAnswer => ({ searchResult, serverRecordUnderDerivedId })

/** The answers to `queries` with nothing found for any of them: nothing by search, and nothing under any derived id. */
const nothingFound = (queries: CandidateQueries.Type): Type =>
  queries.map(() =>
    makeRecordAnswer({
      searchResult: ResourceMatch.NothingFound(),
      serverRecordUnderDerivedId: Option.none(),
    })
  )

export { makeRecordAnswer, nothingFound }
export type { RecordAnswer, Type }
