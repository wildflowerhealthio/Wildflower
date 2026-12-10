/**
 * A file set as Place gives it: the picks one format reads together, the
 * settings they were read under, and what Place made of them.
 *
 * @packageDocumentation
 */
import type { FileImporter, FileSetNote } from '@wildflowerhealthio/importer-fundamentals'
import { Data, type ParseResult } from 'effect'

import type { FormatKind, FormatSettings } from '../../formats/index.ts'
import type * as FileSetOrigin from '../records/file-set-origin.ts'
import type * as PlacedResource from '../records/placed-resource.ts'

/**
 * A file set of the one format `K`, and the settings it was read under, of
 * that format's own settings type.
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
    readonly origin: FileSetOrigin.Of<K>
    readonly settings: FormatSettings[K]
    readonly records: readonly PlacedResource.Type[]
    readonly notes: readonly FileSetNote.Type[]
  }
  Unreadable: {
    readonly origin: FileSetOrigin.Of<K>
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

/** The file set of `origin`, read under `settings`: its records, in plan order, and the notes its decode left. */
const read = <K extends FormatKind>(fields: {
  readonly origin: FileSetOrigin.Of<K>
  readonly settings: FormatSettings[K]
  readonly records: readonly PlacedResource.Type[]
  readonly notes: readonly FileSetNote.Type[]
}): Of<K> => {
  const fileSet: OfOneFormat<K> =
    Data.tagged<Data.TaggedEnum.Value<OfOneFormat<K>, 'Read'>>('Read')(fields)
  return fileSet
}

/** The file set of `origin` that could not be read under `settings`, and why. */
const unreadable = <K extends FormatKind>(fields: {
  readonly origin: FileSetOrigin.Of<K>
  readonly settings: FormatSettings[K]
  readonly error: ParseResult.ParseError | FileImporter.SourceFileNotFound
}): Of<K> => {
  const fileSet: OfOneFormat<K> =
    Data.tagged<Data.TaggedEnum.Value<OfOneFormat<K>, 'Unreadable'>>('Unreadable')(fields)
  return fileSet
}

/** Whether `fileSet` was read. */
const isRead = (fileSet: Type): fileSet is Read => fileSet._tag === 'Read'

/** The records `fileSet` brings, in plan order: none when it could not be read. */
const recordsOf = (fileSet: Type): readonly PlacedResource.Type[] =>
  isRead(fileSet) ? fileSet.records : []

export { isRead, read, recordsOf, unreadable }
export type { Of, Read, Type }
