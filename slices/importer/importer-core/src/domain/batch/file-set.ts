/**
 * A file set as Place gives it: the picks one format reads together, the
 * settings they were read under, and what they were read as.
 *
 * @remarks
 * A sketch for review: types and signatures, no bodies.
 *
 * `FileSetRecord` is `PlacedResource` under the name #1589 gives it; the
 * import below stands for that rename.
 *
 * @packageDocumentation
 */
import type { FileImporter, FileSetNote } from '@wildflowerhealthio/importer-fundamentals'
import type { Data, ParseResult } from 'effect'

import type { FormatKind } from '../../formats/index.ts'
import type * as FileSetRecord from '../records/placed-resource.ts'
import type * as FileSetSettings from './file-set-settings.ts'

/**
 * What a file set was read as.
 *
 * - `Records`: its file-set records, its source files first, in plan
 *   order, beside the notes its decode left (`notes`) and the notes its
 *   format left on reading it beside the batch's other file sets
 *   (`notesAcrossFileSets`, DICOM's note that two file sets state one
 *   study).
 * - `Unreadable`: its format's decode rejected it, or Place could not
 *   finish it. It brings no record. It stays a file set, with its
 *   settings, because a setting may be why: a LifeLabs report read under
 *   the wrong health-card province is rejected.
 */
type ReadAs = Data.TaggedEnum<{
  Records: {
    readonly records: readonly FileSetRecord.Type[]
    readonly notes: readonly FileSetNote.Type[]
    readonly notesAcrossFileSets: readonly FileSetNote.Type[]
  }
  Unreadable: {
    readonly error: ParseResult.ParseError | FileImporter.SourceFileNotFound
  }
}>

/**
 * A file set of the format `K`: its origin and the settings it was read
 * under (`FileSetSettings.Of`), and what it was read as.
 */
interface Of<K extends FormatKind> extends FileSetSettings.Of<K> {
  readonly readAs: ReadAs
}

/** A file set, whatever its format: one member per format (`FileSetSettings.Type`). */
type Type = { readonly [K in FormatKind]: Of<K> }[FormatKind]

/** The file set's records, in plan order. None for an unreadable file set. */
declare const recordsOf: (fileSet: Type) => readonly FileSetRecord.Type[]

/** Every note of the file set: its decode's, then those left across file sets. None for an unreadable file set. */
declare const notesOf: (fileSet: Type) => readonly FileSetNote.Type[]

export { notesOf, recordsOf }
export type { Of, ReadAs, Type }
