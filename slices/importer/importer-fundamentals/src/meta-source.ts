/**
 * Stamping `meta.source` onto FHIR resources and reading it back: the typed
 * {@link Reference} a stamp names, {@link stamp}, and {@link sourceOf}, the
 * source file a resource names.
 *
 * @remarks
 * {@link stamp} takes a {@link Reference} rather than a bare `string` — the
 * slice's one currency for "which source file" — so the only place it could be
 * laundered back into an unconstrained string is closed. The vocabulary lives
 * here, beside its one consumer, which keeps this module free of the codec and
 * of any schema import.
 *
 * @packageDocumentation
 */

import type { Meta } from '@wildflowerhealthio/fhir-r4/data-types'
import { Option, pipe } from 'effect'

const REFERENCE_PREFIX = 'DocumentReference/'

/**
 * A typed FHIR reference to a source file's `DocumentReference`, carrying the
 * invariant that the string is `DocumentReference/<id>` at the type level.
 */
type Reference = `DocumentReference/${string}`

/** The reference a resource stamped with this source file names. */
const makeReference = (id: string): Reference => `${REFERENCE_PREFIX}${id}`

/** Whether `literal` is a {@link Reference}: a literal reference to a `DocumentReference`. */
const isReference = (literal: string): literal is Reference => literal.startsWith(REFERENCE_PREFIX)

// SKETCH (source files).
// Each format's decode writes `meta` on its own records. This module is what
// the formats share for it, and nothing calls it over a format's records
// after its decode. It gains one function beside `stamp`:
//
//   /**
//    * The `meta.source` that names `sourceFile`, a source file of the same
//    * file set: the literal it is written under when it is added as new
//    * (`SourceFile.idWhenAddedOf`), which the plan lands where the source
//    * file lands. `None` for a source file with no key, which no record can
//    * name before it has an id.
//    */
//   const referenceTo: (sourceFile: DocumentReference) => Option.Option<Reference>
//
// A decode chooses which records carry a `meta.source` and which source file
// each names: `pipe(record, MetaSource.stamp(reference))`. A format that
// wants more in `meta` (a tag, a profile, a security label) writes it there
// too. `meta` naming every source merged into a record is not drawn (#2230).
interface Sourceable {
  readonly meta: typeof Meta.Schema.Type | null
}

/** `resource` with its `meta.source` naming `source`, the rest of its `meta` kept. */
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

/** The source file `resource`'s `meta.source` names; `None` when it names none. */
const sourceOf = (resource: Sourceable): Option.Option<Reference> =>
  pipe(
    Option.fromNullable(resource.meta),
    Option.flatMap((meta) => Option.fromNullable(meta.source)),
    Option.filter(isReference)
  )

export { isReference, makeReference, sourceOf, stamp }
export type { Reference }
