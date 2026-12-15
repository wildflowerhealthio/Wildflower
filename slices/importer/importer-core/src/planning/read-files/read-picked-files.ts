/**
 * A picked batch read into file sets: each claimed format's decode
 * finished by Place for the import plan, with nothing planned; and one
 * file set read again under other settings.
 *
 * @packageDocumentation
 */
import type { FormatDecode, PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Effect } from 'effect'

import type { BatchAsRead, ContentHashes, FileSet } from '../../domain/index.ts'
import type { FormatKind, FormatSettings } from '../../formats/index.ts'
import { claimedEntries, claimPicks, type ReadRegistry } from './claim-picks.ts'
import { fileSetsOf } from './file-sets-of.ts'

/**
 * The file sets of `files`, the picks the format `format` claimed, read
 * under its `defaultSettings`, their source files minted under
 * `contentHashes`, and the picks its `groupBy` put in no file set.
 *
 * @remarks
 * Generic in `K`, so `registry[format]` is that format's importer: a caller
 * holding a `format: FormatKind` could not call
 * `registry[format].decode(files, registry[format].defaultSettings)`, since
 * TypeScript does not correlate two union-indexed accesses.
 */
const readFormat = <K extends FormatKind, R>(
  registry: ReadRegistry<R>,
  contentHashes: ContentHashes.Type,
  format: K,
  files: readonly PickedFile.Type[]
): Effect.Effect<
  {
    readonly fileSets: readonly FileSet.Of<K>[]
    readonly unreadableFiles: readonly FormatDecode.UnreadableFile[]
  },
  never,
  R
> => {
  const { defaultSettings } = registry[format]
  return Effect.flatMap(registry[format].decode(files, defaultSettings), (decoded) =>
    Effect.map(
      fileSetsOf(registry[format], defaultSettings, contentHashes, decoded),
      (fileSets) => ({
        fileSets,
        unreadableFiles: decoded.unreadableFiles,
      })
    )
  )
}

/**
 * Read `picks` as file sets: each format that claims a pick decodes its
 * picks under its `defaultSettings`, and Place finishes each file set it
 * decoded (`fileSetsOf`). A pick that is the same file as an earlier one is
 * read by no format (`claimPicks`).
 *
 * @param registry - The registered formats' `detect`s, `defaultSettings`
 *   and `decode`s
 * @param picks - The batch, in pick order
 * @returns Every file set, format by format in registry order, each
 *   format's in the order of their first picked files; the picks a format
 *   claimed that are in no file set; the unrecognized picks; and the
 *   duplicates. It requires
 *   what the registry's decodes require.
 *
 * @remarks
 * Formats decode concurrently. A file set its decode rejects, or Place
 * cannot finish, is `Unreadable`, and the rest of the batch is read.
 */
const readPickedFiles = <R>(
  registry: ReadRegistry<R>,
  picks: readonly PickedFile.NamedBytes[]
): Effect.Effect<Omit<BatchAsRead, 'readAt'>, never, R> =>
  Effect.flatMap(
    claimPicks(registry, picks),
    ({ claimed, contentHashes, unrecognized, duplicates }) =>
      Effect.map(
        Effect.forEach(
          claimedEntries(claimed),
          ([format, files]) => readFormat(registry, contentHashes, format, files),
          { concurrency: 'unbounded' }
        ),
        (formats): Omit<BatchAsRead, 'readAt'> => ({
          fileSets: formats.flatMap(({ fileSets }) => fileSets),
          unreadableFiles: formats.flatMap(({ unreadableFiles }) => unreadableFiles),
          unrecognizedFiles: unrecognized,
          duplicateFiles: duplicates,
        })
      )
  )

/**
 * The one file set of `decoded`, the decode of one file set's picked files
 * again; a defect when it holds anything else.
 */
const onlyFileSetOf = <K extends FormatKind>(
  decoded: FormatDecode.Decoded<K>,
  fileSets: readonly FileSet.Of<K>[]
): Effect.Effect<FileSet.Of<K>> =>
  Arr.match(fileSets, {
    onEmpty: () => Effect.dieMessage('A file set read again gave no file set'),
    onNonEmpty: ([fileSet, ...others]) =>
      others.length === 0 && decoded.unreadableFiles.length === 0
        ? Effect.succeed(fileSet)
        : Effect.dieMessage('A file set read again gave more than that file set'),
  })

/**
 * `fileSet` read again under `settings`: its format's `decode` on its own
 * picked files, then Place, minting their source files under the content
 * hashes it holds.
 *
 * @param registry - The registered formats' `decode`s
 * @param fileSet - The file set to read again, whose format and picked files are read
 * @param settings - Its format's settings to read it under
 * @returns The file set, `Read` or `Unreadable`, requiring what the
 *   registry's decodes require
 *
 * @remarks
 * A format's `decode` groups the files it is given, so given one file set's
 * picked files it gives that file set back; its `groupBy` takes no
 * settings, so it groups them as it did. The picked files keep the ids
 * `claimPicks` gave them, so each file-set record's batch-scoped key and record
 * key are built on them as before. Decoding is the cost (a PDF's text, a
 * DICOM study's headers), so nothing else is decoded, and nothing is hashed.
 */
const readFileSetAgain = <K extends FormatKind, R>(
  registry: ReadRegistry<R>,
  { format, pickedFiles, contentHashes }: FileSet.Of<K>,
  settings: FormatSettings[K]
): Effect.Effect<FileSet.Of<K>, never, R> =>
  Effect.flatMap(registry[format].decode(pickedFiles, settings), (decoded) =>
    Effect.flatMap(fileSetsOf(registry[format], settings, contentHashes, decoded), (fileSets) =>
      onlyFileSetOf(decoded, fileSets)
    )
  )

export { readFileSetAgain, readPickedFiles }
