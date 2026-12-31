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
 *
 * SKETCH (#1470). `sourceRecordId` is the id the source itself keeps this
 * record under, stated by the format that knows it: a Rexall profile's
 * `uid`, a Shoppers `patientId` or prescription id, a FHIR server's id, a
 * LifeLabs `Lab No`. Two files with the same one hold the same record, read
 * twice. `None` when the source gave none, and always for a number or a name
 * that says who a person is, not which record this is: a health card number,
 * a DICOM Patient ID whose issuer is not stated as a URI, a printed name and
 * birth date. Those stay among the resource's identifiers, where matching
 * reads them.
 *
 * It takes over from the first of the resource's identifiers
 * (`DecodedResource.keyIdentifierOf`), which is read as the record's own id
 * today whatever it is. Every reader of that for identity reads this.
 */
interface Type {
  readonly fileSetScopedKey: string
  readonly resource: FhirResourceWithoutId
  readonly sourceUrl: Option.Option<URL>
  // SKETCH (#1470)
  readonly sourceRecordId: Option.Option<IdentifierAndReference.QualifiedIdentifierType>
}

export type { Type }
