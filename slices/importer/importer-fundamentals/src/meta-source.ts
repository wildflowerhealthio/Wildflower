/**
 * Stamping `meta.source` onto FHIR resources: the typed {@link Reference} a
 * stamp names, the single-resource {@link stamp}, and
 * {@link stampAdopted} that walks every resource in an adopted file set's sections,
 * asking for each which source file it names.
 *
 * @remarks
 * Both stamps take a {@link Reference} rather than a bare `string` — the
 * slice's one currency for "which source file" — so the only place it could be
 * laundered back into an unconstrained string is closed. The vocabulary lives
 * here, beside its one consumer, which keeps this module free of the codec and
 * of any schema import.
 *
 * @packageDocumentation
 */

import type { Meta } from '@wildflowerhealthio/fhir-r4/data-types'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'

import type * as AdoptedFileSet from './adopted-file-set.ts'
import * as SectionedList from './sectioned-list.ts'

const REFERENCE_PREFIX = 'DocumentReference/'

/**
 * A typed FHIR reference to a source file's `DocumentReference`, carrying the
 * invariant that the string is `DocumentReference/<id>` at the type level.
 */
type Reference = `DocumentReference/${string}`

/** The reference a resource stamped with this source file names. */
const makeReference = (id: string): Reference => `${REFERENCE_PREFIX}${id}`

interface Sourceable {
  readonly meta: typeof Meta.Schema.Type | null
}

const stamp = <TResource extends Sourceable>(
  resource: TResource,
  source: Reference
): TResource => ({
  ...resource,
  meta: {
    lastUpdated: null,
    profile: [],
    security: [],
    tag: [],
    versionId: null,
    ...resource.meta,
    source,
  },
})

/**
 * `adopted` with every record's `meta.source` naming the source file
 * `sourceOf` says it was read from.
 */
const stampAdopted = (
  adopted: AdoptedFileSet.Type,
  sourceOf: (resource: FhirResourceWithId) => Reference
): AdoptedFileSet.Type => ({
  ...adopted,
  sectionedList: SectionedList.map(adopted.sectionedList, (row) => ({
    ...row,
    resource: stamp(row.resource, sourceOf(row.resource)),
  })),
})

export { makeReference, stamp, stampAdopted }
export type { Reference, Sourceable }
