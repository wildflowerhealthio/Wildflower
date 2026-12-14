/**
 * A placed resource: one copy of a record, as one file set of an import brought
 * it through Place, before anything is chosen.
 *
 * @packageDocumentation
 */
import type { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  type DecodedFileSet,
  type FileImporter,
  FormatDecode,
  ProvisionalId,
} from '@wildflowerhealthio/importer-fundamentals'
import { Option } from 'effect'

import type { FormatKind } from '../../formats/index.ts'
import * as RecordKey from './record-key.ts'

/**
 * One copy of a record, from one file set: the record as Place
 * finished it (placed, linked to its source files and stamped, its
 * references as decoded), detached, beside where it came from, how the plan
 * shows it, and the id Place gave it.
 */
interface Type {
  /**
   * The id of the file set the copy came from: a `FileSet.Id`, spelled
   * `FormatDecode.Id` because `records/` comes before `batch/`.
   */
  readonly fileSetId: FormatDecode.Id<FormatKind>
  /** The copy's importer-assigned key, unique within the batch. */
  readonly importerAssignedKey: string
  /** The title the plan shows the copy under. */
  readonly title: string
  /** Whether the record is a placeholder, built from a reference to it (`DecodedFileSet.PlacedRecord`'s `isPlaceholder`). */
  readonly isPlaceholder: boolean
  readonly resource: DetachedResource.Type
  /** The URL a source served the record at (`FileSetRecord.Type`'s `sourceUrl`). */
  readonly sourceUrl: Option.Option<URL>
  /** The id Place gave the copy (`ProvisionalId`). */
  readonly provisionalId: ProvisionalId.Type
}

/**
 * A record's review title, the one title every record of a set is reviewed
 * under, read off its provisional id: for a keyed record, the literal reference Place
 * writes it under, `<Type>/<id>`, its derived id; for a keyless record, whose
 * minted id changes on every re-decode, its type and its importer-assigned key, `<Type>
 * (<importerAssignedKey>)`.
 */
const writtenReferenceTitle = (
  resourceType: DetachedResource.Type['resourceType'],
  provisionalId: ProvisionalId.Type,
  importerAssignedKey: string
): string =>
  ProvisionalId.match(provisionalId, {
    Derived: (derived) => ProvisionalId.literalReference(resourceType, derived),
    Minted: () => `${resourceType} (${importerAssignedKey})`,
  })

/**
 * The copy of a record of the file set of `fileSetId`, as Place finished it:
 * keyed by its importer-assigned key, `keyPrefix` before its local key
 * (`FormatDecode.importerAssignedKey`), and
 * titled by {@link writtenReferenceTitle}.
 *
 * @param fileSetId - The id of the file set the record came from
 * @param keyPrefix - What every importer-assigned key of the file set starts with (`FileSet.keyPrefixOf`)
 * @param placed - The record as `DecodedFileSet.placedRecordsOf` placed it, beside its provisional id
 * @param finishedResource - The record's resource under its provisional id, as the
 *   format's hooks linked it and Place stamped it
 */
const fromPlacedRecord = (
  fileSetId: FormatDecode.Id<FormatKind>,
  keyPrefix: string,
  { record, provisionalId, isPlaceholder }: DecodedFileSet.PlacedRecord,
  finishedResource: FhirResourceWithId
): Type => {
  const importerAssignedKey = FormatDecode.importerAssignedKey(keyPrefix, record.localKey)
  return {
    fileSetId,
    importerAssignedKey,
    title: writtenReferenceTitle(record.resource.resourceType, provisionalId, importerAssignedKey),
    isPlaceholder,
    resource: { ...finishedResource, id: null },
    sourceUrl: record.sourceUrl,
    provisionalId,
  }
}

/**
 * The copy of the source file one picked file of the file set of `fileSetId` is
 * stored as, as Place finished it (minted, carrying what the file
 * identified itself as, linked to the set's records), its content-derived id
 * its provisional id.
 */
const fromSourceFile = (
  fileSetId: FormatDecode.Id<FormatKind>,
  { pickedFile, sourceFile }: FileImporter.PickedSourceFile
): Type => ({
  fileSetId,
  importerAssignedKey: FormatDecode.sourceFileKey(pickedFile),
  title: pickedFile.fileName,
  isPlaceholder: false,
  resource: { ...sourceFile, id: null },
  sourceUrl: Option.none(),
  provisionalId: ProvisionalId.Derived({ id: sourceFile.id }),
})

/** The literal reference Place gives `copy`, `<Type>/<id>` under its provisional id. */
const provisionalLiteralOf = ({ resource, provisionalId }: Type): string =>
  ProvisionalId.literalReference(resource.resourceType, provisionalId)

/** The key of the record `copy` is a copy of (`RecordKey.make`). */
const recordKeyOf = ({ resource, sourceUrl, importerAssignedKey }: Type): RecordKey.Type =>
  RecordKey.make({ resource, sourceUrl, importerAssignedKey })

export { fromPlacedRecord, fromSourceFile, recordKeyOf, provisionalLiteralOf }
export type { Type }
