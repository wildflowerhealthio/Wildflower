/**
 * Build the external reference target queries: the first part of Find
 * external reference targets, what to ask the server about an import's
 * external references.
 *
 * @packageDocumentation
 */
import { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import type { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'

import * as ExternalReferenceTargetQueries from './external-reference-target-queries.ts'

/**
 * The queries of `externalReferences`: for each, the search for its target
 * (`MatchQuery.fromLogicalReference`).
 *
 * @param externalReferences - The import's external references (`RecordReferences.Type`'s `external`)
 */
const buildExternalReferenceTargetQueries = (
  externalReferences: readonly LogicalReference.Type[]
): ExternalReferenceTargetQueries.Type =>
  externalReferences.map((externalReference) =>
    ExternalReferenceTargetQueries.makeExternalReferenceQuery({
      externalReference,
      search: MatchQuery.fromLogicalReference(externalReference),
    })
  )

export { buildExternalReferenceTargetQueries }
