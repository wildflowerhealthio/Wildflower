/**
 * A file set as Place gives it: the picks one format reads together, the
 * settings they were read under, and what Place made of them.
 *
 * @packageDocumentation
 */
import {
  type FileImporter,
  type FileSetNote,
  FormatDecode,
  type PickedFile,
  FileSetId,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Data, type ParseResult } from 'effect'

import type { FormatKind, FormatSettings } from '../../formats/index.ts'
import type * as FileSetRecord from '../records/file-set-record.ts'
import type * as ContentHashes from './content-hashes.ts'

/**
 * What every batch-scoped key of the file set of `pickedFiles` starts
 * with: its first picked file's prefix (`FormatDecode.keyPrefix`), as Place
 * keys the set's file-set records.
 */
const keyPrefixOf = (pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.Type>): string =>
  FormatDecode.keyPrefix(Arr.headNonEmpty(pickedFiles))

/**
 * A file set of the one format `K`: its id, its format, its picked files in
 * pick order, the content hash of each, and the settings it was read under,
 * of that format's own settings type. Reading it again mints its source
 * files under the hashes it holds, so its picks are hashed only where the
 * batch was read.
 *
 * - `Read`: its records, its source files first, in plan order, and the
 *   notes its decode left.
 * - `Unreadable`: its format's decode rejected it, or Place could not
 *   finish it. It brings no record. It keeps its settings because a setting
 *   may be why: a LifeLabs report read under the wrong health-card
 *   province is rejected.
 */
type OfOneFormat<K extends FormatKind> = Data.TaggedEnum<{
  Read: {
    readonly id: FileSetId.Type<K>
    readonly format: K
    readonly pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.Type>
    readonly contentHashes: ContentHashes.Type
    readonly settings: FormatSettings[K]
    readonly records: readonly FileSetRecord.Type[]
    readonly notes: readonly FileSetNote.Type[]
  }
  Unreadable: {
    readonly id: FileSetId.Type<K>
    readonly format: K
    readonly pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.Type>
    readonly contentHashes: ContentHashes.Type
    readonly settings: FormatSettings[K]
    readonly error: ParseResult.ParseError | FileImporter.SourceFileNotFound
  }
}>

/**
 * A file set of a format among `K`, one member per format, so its settings
 * are always of its own format's settings type.
 *
 * @remarks
 * Mapped over `K` and indexed by it rather than `OfOneFormat<K>` itself. For
 * one format the two are the same; over several, `OfOneFormat<FormatKind>`
 * would let a DICOM file set hold LifeLabs settings. A function that needs
 * a file set's format and settings to agree takes `Of<K>` for a generic `K`,
 * as `readFileSetAgain` does, and gives back an `Of<K>` that is a
 * {@link Type}.
 */
type Of<K extends FormatKind> = { readonly [P in K]: OfOneFormat<P> }[K]

/** A file set, whatever its format. */
type Type = Of<FormatKind>

/** A file set that was read. */
type Read = Extract<Type, { readonly _tag: 'Read' }>

/**
 * The file set of `pickedFiles`, whose content hashes are `contentHashes`,
 * decoded by `format` and read under `settings`: its records, in plan
 * order, and the notes its decode left.
 */
const read = <K extends FormatKind>({
  format,
  pickedFiles,
  contentHashes,
  settings,
  records,
  notes,
}: {
  readonly format: K
  readonly pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.Type>
  readonly contentHashes: ContentHashes.Type
  readonly settings: FormatSettings[K]
  readonly records: readonly FileSetRecord.Type[]
  readonly notes: readonly FileSetNote.Type[]
}): Of<K> => {
  const fileSet: OfOneFormat<K> = Data.tagged<Data.TaggedEnum.Value<OfOneFormat<K>, 'Read'>>(
    'Read'
  )({
    id: FileSetId.make(format, pickedFiles),
    format,
    pickedFiles,
    contentHashes,
    settings,
    records,
    notes,
  })
  return fileSet
}

/**
 * The file set of `pickedFiles`, whose content hashes are `contentHashes`,
 * decoded by `format`, that could not be read under `settings`, and why.
 */
const unreadable = <K extends FormatKind>({
  format,
  pickedFiles,
  contentHashes,
  settings,
  error,
}: {
  readonly format: K
  readonly pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.Type>
  readonly contentHashes: ContentHashes.Type
  readonly settings: FormatSettings[K]
  readonly error: ParseResult.ParseError | FileImporter.SourceFileNotFound
}): Of<K> => {
  const fileSet: OfOneFormat<K> = Data.tagged<Data.TaggedEnum.Value<OfOneFormat<K>, 'Unreadable'>>(
    'Unreadable'
  )({
    id: FileSetId.make(format, pickedFiles),
    format,
    pickedFiles,
    contentHashes,
    settings,
    error,
  })
  return fileSet
}

/** Whether `fileSet` was read. */
const isRead = (fileSet: Type): fileSet is Read => fileSet._tag === 'Read'

/** The records `fileSet` brings, in plan order: none when it could not be read. */
const recordsOf = (fileSet: Type): readonly FileSetRecord.Type[] =>
  isRead(fileSet) ? fileSet.records : []

export { isRead, keyPrefixOf, read, recordsOf, unreadable }
export type { Of, Read, Type }
