/**
 * External reference target queries: what an import asks the server about
 * its external references, each question beside the external reference that
 * asks it.
 *
 * @packageDocumentation
 */
import type { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import type { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'

/** What an import asks the server about one external reference. */
interface ExternalReferenceQuery {
  readonly externalReference: LogicalReference.Type
  /** The search for its target, by identifier. */
  readonly search: MatchQuery.Type
}

/** One query per external reference, in `RecordReferences.Type`'s `external` order. */
type Type = readonly ExternalReferenceQuery[]

/** The query of `externalReference`: its `search`. */
const makeExternalReferenceQuery = ({
  externalReference,
  search,
}: ExternalReferenceQuery): ExternalReferenceQuery => ({ externalReference, search })

export { makeExternalReferenceQuery }
export type { ExternalReferenceQuery, Type }
