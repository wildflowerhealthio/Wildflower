/**
 * What one format's decode brings to an import, as Place finished it: its
 * copies of records, the notes its file sets left and the picked files it
 * could not read.
 *
 * @packageDocumentation
 */
import type {
  FileSetNote,
  FormatDecode,
  PickedFile,
} from '@wildflowerhealthio/importer-fundamentals'
import type { Array as Arr } from 'effect'

import type * as FileSetOrigin from '../records/file-set-origin.ts'
import type * as PlacedResource from '../records/placed-resource.ts'

/** The notes one file set's decode left, each by its job, beside the file set (its `origin`). */
interface FileSetNotes {
  readonly origin: FileSetOrigin.Type
  readonly notes: Arr.NonEmptyReadonlyArray<FileSetNote.Type>
}

/**
 * What one format's decode brings to an import: its format, the picked
 * files it claimed, every copy of the file sets Place finished,
 * in plan order, the notes of each finished set that left any, and a row
 * per picked file it could not read.
 *
 * @typeParam TFormat - The format's tag, as its decode's
 *   `FormatDecode.Decoded` carries it
 *
 * @remarks
 * `files` are the picks the format's decode read (`FormatDecode.Decoded`'s
 * `files`), every one of them whether it was read or not, so the format can
 * be read again from them under other settings (`readFormatAgain`).
 */
interface FormatCopies<TFormat extends string> {
  readonly format: TFormat
  readonly files: readonly PickedFile.Type[]
  readonly copies: readonly PlacedResource.Type[]
  readonly notes: readonly FileSetNotes[]
  readonly unreadableFiles: readonly FormatDecode.UnreadableFile[]
}

export type { FileSetNotes, FormatCopies }
