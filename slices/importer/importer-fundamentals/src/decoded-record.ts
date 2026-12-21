/**
 * A decoded record: one record a format read from a file set, not yet given an id, beside its
 * file-set-scoped key.
 *
 * @packageDocumentation
 */
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResourceWithoutId, identifiersOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Option, pipe } from 'effect'

/**
 * One record of a file set: the record as its source gave it, detached,
 * beside its file-set-scoped key and the URL its source served it at, if any.
 *
 * @remarks
 * `resource` is detached: it has no `id`, since FHIR's logical id only means
 * something within the server that assigned it. A keyed record names itself
 * by its key, the identifier it lists first ({@link keyIdentifierOf}); a
 * keyless one is stored under an id minted for it. Either names every other
 * record of the set by a logical reference (`type` and `identifier`, no
 * literal).
 *
 * `fileSetScopedKey` is the key the format's decode gives the record within its
 * file set: it only has to be unique within the set, and it is stable across a
 * settings re-decode. Its one job is to become the record's batch-scoped key, which Place
 * builds from it (`importer-core`'s `FileSetRecord.fromRecordWithProvisionalId`). It is not the record's `id`,
 * which a detached record has none of.
 *
 * `sourceUrl` is the URL a source served the record at, for a record that
 * nothing else names: a `Binary` a FHIR server served by a read, at
 * `<base>/Binary/<id>` (`fhir-r4-source`'s `ServerRecord.binaryUrlIfRead`), which is
 * the URL a reference or an `Attachment.url` to it is detached to. The
 * import plan resolves those to the record by it, as a FHIR server resolves a
 * transaction bundle's literal references by `Bundle.entry.fullUrl`. `None`
 * for every other record.
 */
interface Type {
  readonly fileSetScopedKey: string
  readonly resource: FhirResourceWithoutId
  readonly sourceUrl: Option.Option<URL>
}

/**
 * The identifier a decoded record's `resource` is keyed by: its first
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
export type { Type }
