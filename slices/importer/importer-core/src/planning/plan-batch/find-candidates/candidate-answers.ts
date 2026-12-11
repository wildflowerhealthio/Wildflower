/**
 * Candidate answers: what a `FindCandidates` found for an import's candidate queries, one
 * answer per query, in the queries' order.
 *
 * @packageDocumentation
 */
import type { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'

import type * as CandidateQueries from './candidate-queries.ts'

/** What was found for one record query. */
interface RecordAnswer {
  /** The server records its search found, best grade first. */
  readonly candidates: readonly ResourceMatch.Candidate[]
  /** The server record its derived id's read found; `None` when its id is minted or the server holds nothing there. */
  readonly serverRecordUnderDerivedId: Option.Option<FhirResourceWithId>
}

/**
 * One answer per record query and one per external reference query, each in
 * its queries' order (`CandidateQueries.Type`). An external reference query's
 * answer is the server records its search found, best grade first.
 */
interface Type {
  readonly records: readonly RecordAnswer[]
  readonly externalReferences: readonly (readonly ResourceMatch.Candidate[])[]
}

/** The answer to a record query: its search's `candidates` and what its derived id's read found, `serverRecordUnderDerivedId`. */
const makeRecordAnswer = ({
  candidates,
  serverRecordUnderDerivedId,
}: RecordAnswer): RecordAnswer => ({ candidates, serverRecordUnderDerivedId })

/** The answers to an import's queries: its `records`' and its `externalReferences`'. */
const make = ({ records, externalReferences }: Type): Type => ({ records, externalReferences })

/** The answers to `queries` with nothing found for any of them: no candidate, and nothing under any derived id. */
const nothingFound = (queries: CandidateQueries.Type): Type =>
  make({
    records: queries.records.map(() =>
      makeRecordAnswer({ candidates: [], serverRecordUnderDerivedId: Option.none() })
    ),
    externalReferences: queries.externalReferences.map(() => []),
  })

export { make, makeRecordAnswer, nothingFound }
export type { RecordAnswer, Type }
