/**
 * A decoded record: one record a format read from a file set, not yet given an id, beside its
 * file-set-scoped key.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithoutId } from '@wildflowerhealthio/fhir-r4/resources'
import type { Option } from 'effect'

/**
 * One record of a file set: its resource as its source gave it, detached,
 * beside its file-set-scoped key and the URL its source served it at, if any.
 *
 * @remarks
 * `resource` is the record's decoded resource, detached (`DecodedResource`).
 *
 * `fileSetScopedKey` is the key the format's decode gives the record within its
 * file set: it only has to be unique within the set, and it is stable across a
 * settings re-decode. Its one job is to become the record's batch-scoped key, which Place
 * builds from it (`importer-core`'s `FileSetRecord.fromRecordWithProvisionalId`). It is not the record's `id`,
 * which a detached record has none of.
 *
 * `sourceUrl` is the URL a source served the record at, for a record that
 * nothing else names: one of a type that cannot hold identifiers (a `Binary`)
 * that a FHIR server served by a read, at `<base>/<Type>/<id>`
 * (`fhir-r4-source`'s `ServerRecord.sourceUrlIfTypeCannotHoldIdentifiers`), which is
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

export type { Type }
