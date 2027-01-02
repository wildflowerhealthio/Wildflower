/**
 * Incoming resource: what it means for a value to hold the resource an import
 * brought, and what can be asked of that resource through the value.
 *
 * @packageDocumentation
 */
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type ResourceType,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import { DecodedResource } from '@wildflowerhealthio/importer-fundamentals'
import type { Option } from 'effect'

/**
 * The property a value answers with its incoming resource under. Registered
 * (`Symbol.for`), so two copies of this module in one bundle agree on it.
 */
const symbol: unique symbol = Symbol.for('@wildflowerhealthio/importer-core/IncomingResource')

/**
 * A value that holds one incoming resource: the resource the import brought,
 * detached (no id), as Place finished it and before the reviewer or the
 * resolver changes anything. It answers with that resource
 * ({@link resourceOf}).
 *
 * @remarks
 * A file-set record answers with its own resource. An
 * incoming record answers with the resource Group settled for the record: the
 * one that prevails among its file-set records, with their identifiers added. A value
 * that holds one of those (a plan entry, a resolved record) answers by asking
 * it.
 *
 * This is never the resource as reviewed (`RecordReviewed.reviewedResourceOf`),
 * as resolved, or as written: a reviewer's edit and a landed reference change
 * those and leave this one as it came.
 *
 * Only a class implements this, as a method on its prototype
 * (`RecordKeyed.Type` says why).
 */
interface Type {
  readonly [symbol]: () => FhirResourceWithoutId
}

/** The incoming resource `holder` holds. */
const resourceOf = (holder: Type): FhirResourceWithoutId => holder[symbol]()

/** The FHIR resource type of `holder`'s incoming resource. */
const resourceTypeOf = (holder: Type): ResourceType.Type => resourceOf(holder).resourceType

/**
 * The first identifier of `holder`'s incoming resource, when qualified
 * (`DecodedResource.firstIdentifierOf`): what a stub to it, or a
 * Practitioner's row, names it by; `None` when it has none. Never what the
 * record is keyed by (`RecordKey.Type`).
 */
const firstIdentifierOf = (
  holder: Type
): Option.Option<IdentifierAndReference.QualifiedIdentifierType> =>
  DecodedResource.firstIdentifierOf(resourceOf(holder))

/** The literal reference to `holder`'s incoming resource under `id`: `<Type>/<id>`. */
const literalReferenceUnder = (holder: Type, id: string): string =>
  `${resourceTypeOf(holder)}/${id}`

export { firstIdentifierOf, literalReferenceUnder, resourceOf, resourceTypeOf, symbol }
export type { Type }
