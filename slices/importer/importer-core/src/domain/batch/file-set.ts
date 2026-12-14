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
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Data, type ParseResult } from 'effect'

import type { FormatKind, FormatSettings } from '../../formats/index.ts'
import type * as PlacedResource from '../records/placed-resource.ts'

/**
 * A file set's id, over its format and every picked file, in order: the
 * same before and after a settings change. It starts with its format's
 * tag, so a file set of the format `K` has an `Id<K>`, and what is keyed by
 * it can be typed by that format (`RequestedSettings`).
 */
type Id<K extends FormatKind> = FormatDecode.Id<K>

/**
 * The id of the file set of `pickedFiles`, decoded by `format`
 * (`FormatDecode.makeId`): every record of the set names its file set by
 * it.
 */
const idOf = <K extends FormatKind>(
  format: K,
  pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.Type>
): Id<K> => FormatDecode.makeId(format, pickedFiles)

/**
 * What every importer-assigned key of the file set of `pickedFiles` starts
 * with: its first picked file's prefix (`FormatDecode.keyPrefix`), as Place
 * keys the set's copies.
 */
const keyPrefixOf = (pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.Type>): string =>
  FormatDecode.keyPrefix(Arr.headNonEmpty(pickedFiles))

/**
 * A file set of the one format `K`: its id, its format, its picked files in
 * pick order, and the settings it was read under, of that format's own
 * settings type.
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
    readonly id: Id<K>
    readonly format: K
    readonly pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.Type>
    readonly settings: FormatSettings[K]
    readonly records: readonly PlacedResource.Type[]
    readonly notes: readonly FileSetNote.Type[]
  }
  Unreadable: {
    readonly id: Id<K>
    readonly format: K
    readonly pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.Type>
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
 * The file set of `pickedFiles`, decoded by `format` and read under
 * `settings`: its records, in plan order, and the notes its decode left.
 */
const read = <K extends FormatKind>({
  format,
  pickedFiles,
  settings,
  records,
  notes,
}: {
  readonly format: K
  readonly pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.Type>
  readonly settings: FormatSettings[K]
  readonly records: readonly PlacedResource.Type[]
  readonly notes: readonly FileSetNote.Type[]
}): Of<K> => {
  const fileSet: OfOneFormat<K> = Data.tagged<Data.TaggedEnum.Value<OfOneFormat<K>, 'Read'>>(
    'Read'
  )({ id: idOf(format, pickedFiles), format, pickedFiles, settings, records, notes })
  return fileSet
}

/** The file set of `pickedFiles`, decoded by `format`, that could not be read under `settings`, and why. */
const unreadable = <K extends FormatKind>({
  format,
  pickedFiles,
  settings,
  error,
}: {
  readonly format: K
  readonly pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.Type>
  readonly settings: FormatSettings[K]
  readonly error: ParseResult.ParseError | FileImporter.SourceFileNotFound
}): Of<K> => {
  const fileSet: OfOneFormat<K> = Data.tagged<Data.TaggedEnum.Value<OfOneFormat<K>, 'Unreadable'>>(
    'Unreadable'
  )({ id: idOf(format, pickedFiles), format, pickedFiles, settings, error })
  return fileSet
}

/** Whether `fileSet` was read. */
const isRead = (fileSet: Type): fileSet is Read => fileSet._tag === 'Read'

/** The records `fileSet` brings, in plan order: none when it could not be read. */
const recordsOf = (fileSet: Type): readonly PlacedResource.Type[] =>
  isRead(fileSet) ? fileSet.records : []

export { idOf, isRead, keyPrefixOf, read, recordsOf, unreadable }
export type { Id, Of, Read, Type }
