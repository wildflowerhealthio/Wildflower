/**
 * A decoded record: one record a format read from a file set, not yet given an id, beside its
 * file-set-scoped key.
 *
 * @packageDocumentation
 */
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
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
 * `sourceRecordId` is the id the source itself keeps this record under,
 * stated by the format that knows it: a Rexall profile's `uid`, a Shoppers
 * `patientId` or prescription id, a FHIR server's id, a LifeLabs `Lab No`, a
 * hospital's patient number under the URI its DICOM files name. Two files
 * with the same one hold the same record, read twice, and the import plan
 * joins them (`importer-core`'s `RecordKey`). `None` when the source gives
 * none, and always for a number or a name that says who a person is rather
 * than which record this is: a health card number, a DICOM Patient ID whose
 * issuer is not stated as a URI, a printed name and birth date. Those stay
 * among the resource's identifiers, where matching reads them.
 */
interface Type {
  readonly fileSetScopedKey: string
  readonly resource: FhirResourceWithoutId
  readonly sourceUrl: Option.Option<URL>
  readonly sourceRecordId: Option.Option<IdentifierAndReference.QualifiedIdentifierType>
}

/** What every {@link literalTo} literal starts with. */
const FILE_SET_SCOPED_LITERAL_PREFIX = 'urn:wildflowerhealth:file-set-scoped-key:'

/**
 * The literal a decoded resource names another record of its file set by,
 * the one under `fileSetScopedKey`: for a record with no identifier to be
 * named by (a DICOM Patient the files name only by a name), or one whose
 * identifier another record of the set shares (two LifeLabs patients of one
 * health card number). Place puts it on that record's provisional literal
 * (`DecodedFileSet.recordsWithProvisionalIdsOf`).
 *
 * @remarks
 * A URN, as a transaction bundle names an entry not yet stored by a
 * `urn:uuid:` `fullUrl`, so it is never a server's URL.
 */
const literalTo = (fileSetScopedKey: string): string =>
  `${FILE_SET_SCOPED_LITERAL_PREFIX}${encodeURIComponent(fileSetScopedKey)}`

/** Whether `literal` is one {@link literalTo} writes, naming a record of its file set. */
const isFileSetScopedLiteral = (literal: string): boolean =>
  literal.startsWith(FILE_SET_SCOPED_LITERAL_PREFIX)

export { isFileSetScopedLiteral, literalTo }
export type { Type }
