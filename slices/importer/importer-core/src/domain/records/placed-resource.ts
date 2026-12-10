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
  ProvisionalId as DecodedRecordProvisionalId,
} from '@wildflowerhealthio/importer-fundamentals'
import { Data, Option } from 'effect'

import type { FormatKind } from '../../formats/index.ts'
import * as RecordKey from './record-key.ts'

/**
 * A placed resource's provisional id, the id Place gave a copy: `Derived`,
 * the same on every import, from the key of a record keyed by identifier or
 * from a source file's content, so a server copy of the record from an
 * earlier import sits under it; or `Minted` for a decoded record with no key
 * identifier, new on every import.
 *
 * @remarks
 * Not `importer-fundamentals`' `ProvisionalId.Type`, imported here as
 * `DecodedRecordProvisionalId`: a decoded record's provisional id, which a
 * `Derived` one also carries the key identifier of. A source file's id is
 * derived from its content and has no key identifier to make a
 * `DecodedRecordProvisionalId.Derived` of, yet it is as stable across imports
 * as the id of a record keyed by identifier. A decoded record's
 * `ProvisionalId` here is its `DecodedRecordProvisionalId` without the key.
 */
type ProvisionalId = Data.TaggedEnum<{
  Derived: { readonly id: string }
  Minted: { readonly id: string }
}>

const { Derived, Minted, $is: isProvisionalId } = Data.taggedEnum<ProvisionalId>()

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
  readonly provisionalId: ProvisionalId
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
  provisionalId: DecodedRecordProvisionalId.match(placed.provisionalId, {
    Derived: ({ id }) => Derived({ id }),
    Minted: ({ id }) => Minted({ id }),
  }),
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
  provisionalId: Derived({ id: sourceFile.id }),
})

/** Whether Place derived `copy`'s id ({@link ProvisionalId}), so it is the same on every import. */
const hasDerivedProvisionalId = (copy: Type): boolean =>
  isProvisionalId('Derived')(copy.provisionalId)

/** The literal reference Place gives `copy`, `<Type>/<id>` under its provisional id. */
const provisionalLiteralOf = ({ resource, provisionalId }: Type): string =>
  `${resource.resourceType}/${provisionalId.id}`

/** The key of the record `copy` is a copy of (`RecordKey.make`). */
const recordKeyOf = ({ resource, sourceUrl, importerAssignedKey }: Type): RecordKey.Type =>
  RecordKey.make({ resource, sourceUrl, importerAssignedKey })

export { fromPlacedRow, fromSourceFile, hasDerivedProvisionalId, recordKeyOf, provisionalLiteralOf }
export type { ProvisionalId, Type }
