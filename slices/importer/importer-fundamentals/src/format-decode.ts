/**
 * One format's decode result, and the identity derivations every id and
 * batch-scoped key in it is built from.
 *
 * @remarks
 * All of them are built on a picked file's `id` — minted once, over the whole
 * batch in the order the files were picked, by `importer-core`'s `claimPicks`.
 * Position takes part in it because picking two files that share a name is
 * ordinary (two `report.pdf`s out of two folders) and a name alone would
 * collide; and a settings re-decode hands the same files back, so everything
 * keyed by an id survives one.
 *
 * {@link keyPrefix} is the one that carries weight beyond uniqueness. A
 * `decodeFileSet` keys resources within *one* set — DICOM's fixed `patient`,
 * HAR's per-archive `har-entry-<index>` — because that is all it can see, while
 * the import plan reads the file-set records of every file set of the batch together,
 * and a file-set record's batch-scoped key is the batch-scoped key a keyless record's
 * `RecordKey` and the reviewer's choices fall back to. Prefixing by the set's
 * first picked file is what keeps those keys distinct across sets, so one
 * file's keyless record is never taken for another's.
 *
 * @packageDocumentation
 */

import type { Array as Arr, ParseResult } from 'effect'

import type * as DecodedFileSet from './decoded-file-set.ts'
import type * as PickedFile from './picked-file.ts'

/** The title one format's files are reported under: their names, in pick order. */
const titleOf = (files: readonly PickedFile.Type[]): string =>
  files.map((file) => file.fileName).join(', ')

/** The id of one picked file under `format`: an {@link UnreadableFile}'s, or an unrecognized picked file's under `unrecognized`. */
const makeFileId = (format: string, file: PickedFile.Type): string => `${format}/${file.id}`

/** The namespace every batch-scoped key decoded out of one file set carries — see the module remarks. */
const keyPrefix = (file: PickedFile.Type): string => `${file.id}/`

/** The batch-scoped key of the record under `fileSetScopedKey` in a file set whose keys carry `prefix` ({@link keyPrefix}): the prefix before the file-set-scoped key. */
const batchScopedKey = (prefix: string, fileSetScopedKey: string): string =>
  `${prefix}${fileSetScopedKey}`

// SKETCH (source files).
// `sourceFileKey` goes: a source file's batch-scoped key is built from its
// file-set-scoped key, as every record's is.
/** The batch-scoped key of a picked file's source file's file-set record, stable across a settings re-decode. */
const sourceFileKey = (file: PickedFile.Type): string =>
  batchScopedKey(keyPrefix(file), `source-file/${file.fileName}`)

/**
 * One format's decode, file set by file set, as its `decode` returns it:
 * `importer-core`'s `fileSetsOf` reads it as the format's file sets.
 *
 * @typeParam P - The picked files the decode was given, which its file sets
 *   hold as they were given: `importer-core`'s read hands it
 *   `PickedFile.WithContentHash`s, so each file set's picked files keep their hashes.
 */
interface Decoded<TFormat extends string, P extends PickedFile.Type = PickedFile.Type> {
  readonly format: TFormat
  readonly files: readonly P[]
  /** The file sets its decode read, in the order of their first picked files. */
  readonly fileSets: readonly DecodedFileSet.Type<P>[]
  /** The picked files its `groupBy` put in no file set, in pick order. */
  readonly unreadableFiles: readonly UnreadableFile[]
  /** The file sets its decode rejected, in the order of their first picked files. */
  readonly unreadableFileSets: readonly UnreadableFileSet<P>[]
}

/** One file set its format's decode rejected: its picked files, in pick order, and why. */
interface UnreadableFileSet<P extends PickedFile.Type = PickedFile.Type> {
  readonly pickedFiles: Arr.NonEmptyReadonlyArray<P>
  readonly error: ParseResult.ParseError
}

/**
 * One picked file its format's `groupBy` put in no file set, because it
 * states no key to group it by, and why (`ParseError`).
 */
interface UnreadableFile {
  /** The format that claimed it. */
  readonly format: string
  readonly pickedFile: PickedFile.Type
  readonly error: ParseResult.ParseError
}

/** The {@link UnreadableFile} of `pickedFile`, which `format` claimed and its `groupBy` rejected with `error`. */
const makeUnreadableFile = (
  format: string,
  pickedFile: PickedFile.Type,
  error: ParseResult.ParseError
): UnreadableFile => ({ format, pickedFile, error })

export { batchScopedKey, keyPrefix, makeFileId, makeUnreadableFile, sourceFileKey, titleOf }
export type { Decoded, UnreadableFile, UnreadableFileSet }
