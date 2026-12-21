import type { WithoutId } from '../data-types/without-id.ts'
import type { FhirResource } from './fhir-resource.ts'

/**
 * A {@link FhirResource} with no `id`: one that carries no server's id,
 * because no server has stored it or because it was detached from the one
 * that did. The counterpart of `FhirResourceWithId`.
 */
type FhirResourceWithoutId = WithoutId<FhirResource>

export type { FhirResourceWithoutId }
