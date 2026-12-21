/**
 * A decoded resource: the FHIR resource of one record a format read from a
 * file set, detached, and the key it names itself by.
 *
 * @remarks
 * Detached means it has no `id`, since FHIR's logical id only means
 * something within the server that assigned it. A keyed resource names
 * itself by its key, the identifier it lists first ({@link keyIdentifierOf});
 * a keyless one is stored under an id minted for it. Either names every
 * other record of its file set by a logical reference (`type` and
 * `identifier`, no literal).
 *
 * @packageDocumentation
 */
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResourceWithoutId, identifiersOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Option, pipe } from 'effect'

/**
 * The identifier a decoded resource is keyed by: its first
 * identifier, when that identifier has both a `system` and a `value`; `None`
 * for a keyless record.
 *
 * @remarks
 * Only `identifier[0]` is read: a decoder that knows a record's own id
 * writes it there, and a record whose source gave it no id is keyed by
 * whatever identifier the source wrote first. A record with no identifier, an
 * unqualified first one, or no `identifier` element at all (`Binary`) is
 * keyless, and is stored under an id minted for it.
 */
const keyIdentifierOf = (
  resource: FhirResourceWithoutId
): Option.Option<IdentifierAndReference.QualifiedIdentifierType> =>
  pipe(
    Arr.head(identifiersOf(resource)),
    Option.filter(IdentifierAndReference.isQualifiedIdentifier)
  )

/** `resource`'s key as its wire carries it: the `system` and `value` of its {@link keyIdentifierOf}. */
const keyOf = (
  resource: FhirResourceWithoutId
): Option.Option<IdentifierAndReference.QualifiedIdentifierEncoded> =>
  Option.map(keyIdentifierOf(resource), ({ system, value }) => ({ system: system.href, value }))

export { keyIdentifierOf, keyOf }
