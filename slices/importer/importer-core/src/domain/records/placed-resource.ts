/**
 * A placed resource: one copy of a record, as one file set of an import brought
 * it through Place, before anything is chosen.
 *
 * @packageDocumentation
 */
import type { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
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
  /** Whether the record is a placeholder, built from a reference to it (`FileSetRow.Type`'s `isPlaceholder`). */
  readonly isPlaceholder: boolean
  readonly resource: DetachedResource.Type
  /** The URL a source served the record at (`FileSetRecord.Type`'s `sourceUrl`). */
  readonly sourceUrl: Option.Option<URL>
  /**
   * The id Place gave the copy: `Derived` from the key of a record keyed by
   * identifier or from a source file's content, so a server copy of the
   * record from an earlier import sits under it; or `Minted`.
   */
  readonly provisionalId: ProvisionalId.Type
}

/**
 * The copy of a record of the file set of `fileSetId`, from its row as Place
 * finished it: given its importer-assigned key, titled and given its id as placing decided
 * (`DecodedFileSet.placedRowsOf`), then linked and stamped.
 */
const fromPlacedRow = (
  fileSetId: FormatDecode.Id<FormatKind>,
  { importerAssignedKey, title, isPlaceholder, resource, placed }: DecodedFileSet.PlacedRow
): Type => ({
  fileSetId,
  importerAssignedKey,
  title,
  isPlaceholder,
  resource: { ...resource, id: null },
  sourceUrl: placed.record.sourceUrl,
  provisionalId: placed.provisionalId,
})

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

export { fromPlacedRow, fromSourceFile, recordKeyOf, provisionalLiteralOf }
export type { Type }
