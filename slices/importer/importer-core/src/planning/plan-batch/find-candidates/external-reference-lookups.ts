/**
 * External reference lookups: what an import asks the server about each of
 * its external references, and what it answers, apart from finding its
 * records' candidates.
 *
 * @remarks
 * An external reference is a logical reference: it carries no resource to
 * grade, so its target is only ever found exactly, by identifier. Its
 * answer is those resources, not candidates to choose among.
 *
 * @packageDocumentation
 */
import {
  type FhirR4ResourcesHttpApiClient,
  MatchQuery,
  ResourceMatch,
} from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId, LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Effect } from 'effect'

/** What an import asks the server about one external reference: the search for its target. */
interface Query {
  readonly externalReference: LogicalReference.Type
  readonly search: MatchQuery.Type
}

/** What the server holds of one external reference's target: the resources found exactly, by identifier. */
type Answer = readonly FhirResourceWithId[]

/**
 * How an import finds what the server holds of its external references
 * (`RecordReferences.Type`'s `external`): given their queries, one answer
 * per query, in the queries' order ({@link lookUpOnServer}, or
 * {@link nothingFound}).
 */
type Type<out E, out R> = (queries: readonly Query[]) => Effect.Effect<readonly Answer[], E, R>

/** The query of `externalReference`: the search for its target (`MatchQuery.fromLogicalReference`). */
const queryOf = (externalReference: LogicalReference.Type): Query => ({
  externalReference,
  search: MatchQuery.fromLogicalReference(externalReference),
})

/** Nothing is found for any query, and nothing is sent: an import with no server. */
const nothingFound: Type<never, never> = (queries) => Effect.succeed(queries.map(() => []))

/**
 * The answers to `queries` from the FHIR server: each target's resources
 * found exactly, by identifier (`ResourceMatch.searchExactly`).
 *
 * @returns One answer per query, in the queries' order; fails when any
 *   search fails, since a failed search is not "no match"
 *
 * @remarks
 * Its searches are its own: a type that both a record and an external
 * reference name is searched by identifier once for each lookup.
 */
const lookUpOnServer: Type<ResourceMatch.Failure, FhirR4ResourcesHttpApiClient> = (queries) =>
  ResourceMatch.searchExactly(queries.map(({ search }) => search))

export { lookUpOnServer, nothingFound, queryOf }
export type { Answer, Query, Type }
