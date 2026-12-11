/**
 * External reference lookups: what Find candidates asks the server about each
 * external reference of an import, and what it answers.
 *
 * @remarks
 * An external reference is a logical reference: it carries no resource to
 * grade, so its target is only ever found exactly, by identifier. Its
 * answer is those resources, not candidates to choose among.
 *
 * @packageDocumentation
 */
import { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId, LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'

/** What Find candidates asks the server about one external reference: the search for its target. */
interface Query {
  readonly externalReference: LogicalReference.Type
  readonly search: MatchQuery.Type
}

/** What the server holds of one external reference's target: the resources found exactly, by identifier. */
type Answer = readonly FhirResourceWithId[]

/** The query of `externalReference`: the search for its target (`MatchQuery.fromLogicalReference`). */
const queryOf = (externalReference: LogicalReference.Type): Query => ({
  externalReference,
  search: MatchQuery.fromLogicalReference(externalReference),
})

/** The answers to `queries` with nothing found for any of them. */
const nothingFound = (queries: readonly Query[]): readonly Answer[] => queries.map(() => [])

export { nothingFound, queryOf }
export type { Answer, Query }
