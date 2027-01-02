/**
 * A format's decode read as file sets: each file set's source files and
 * records as Place finishes them for the import plan, placed, linked and
 * stamped, with no reference between them resolved, and each file set the
 * decode rejected or Place could not finish.
 *
 * @packageDocumentation
 */
import {
  DecodedFileSet,
  type FileImporter,
  type FormatDecode,
  PickedFile,
  FileSetId,
  ProvisionalId,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Effect, Order, type ParseResult } from 'effect'

import { FileSet } from '../../domain/index.ts'
import type { FormatKind, FormatSettings } from '../../formats/index.ts'
import { linkAndStamp, mintSourceFiles, type PlacingFormat } from './place-decoded.ts'

/**
 * One file set read: its records, its source files first, then those it
 * decoded in section order, their implied records last, the notes its
 * decode left and what its decode's questions answered.
 *
 * @remarks
 * Place's own steps: its source files are minted
 * (`mintSourceFiles`), its records placed (`DecodedFileSet.recordsWithProvisionalIdsOf`,
 * each beside its provisional id) and both linked and stamped
 * (`linkAndStamp`), but no reference between the set's records is
 * resolved. Where a reference lands is the reviewer's choice of the record
 * it names, so each file-set record names the set's other records as decoded.
 */
// SKETCH (source files).
// `placeFileSet` loses `mintSourceFiles` and `linkAndStamp`, and fails with a
// `ParseError` alone. It takes no importer and requires no `PickedFile.Format`,
// so `finishedFileSetOf` provides none and `PlacingFormat` goes: Place reads
// nothing off the importer.
//
//   const placeFileSet: <K extends FormatKind>(
//     settings: FormatSettings[K],
//     format: K,
//     fileSet: DecodedFileSet.Type
//   ) => Effect.Effect<FileSet.Of<K>, ParseResult.ParseError>
const placeFileSet = <K extends FormatKind>(
  importer: PlacingFormat,
  settings: FormatSettings[K],
  format: K,
  pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.WithContentHash>,
  fileSet: DecodedFileSet.Type<PickedFile.WithContentHash>
): Effect.Effect<
  FileSet.Of<K>,
  ParseResult.ParseError | FileImporter.SourceFileNotFound,
  PickedFile.Format
> =>
  Effect.gen(function* () {
    const sourceFiles = yield* mintSourceFiles(fileSet)
    const recordsWithProvisionalIds = yield* DecodedFileSet.recordsWithProvisionalIdsOf(
      fileSet.sectionedList,
      ProvisionalId.randomResourceId
    )
    const records = yield* linkAndStamp(
      importer,
      FileSetId.make(format, pickedFiles),
      DecodedFileSet.asOf(fileSet),
      FileSet.keyPrefixOf(pickedFiles),
      sourceFiles,
      recordsWithProvisionalIds
    )
    return FileSet.read({
      format,
      pickedFiles,
      settings,
      records,
      notes: fileSet.notes,
      answeredDecodeDiagnosticQuestions: fileSet.answeredDecodeDiagnosticQuestions,
    })
  })

/**
 * The file set of `fileSet`, a set of the format `format` decoded under
 * `settings`, as Place finishes it: `Read`, or `Unreadable` with why Place
 * could not finish it (a source file that cannot be minted, an implied record
 * its schema rejects, a record naming a file no picked file of the set
 * identifies as).
 */
const finishedFileSetOf = <K extends FormatKind>(
  importer: PlacingFormat,
  settings: FormatSettings[K],
  format: K,
  fileSet: DecodedFileSet.Type<PickedFile.WithContentHash>
): Effect.Effect<FileSet.Of<K>> => {
  const pickedFiles = Arr.map(fileSet.pickedFiles, ({ pickedFile }) => pickedFile)
  return placeFileSet(importer, settings, format, pickedFiles, fileSet).pipe(
    Effect.catchAll((error) =>
      Effect.succeed(FileSet.unreadable({ format, pickedFiles, settings, error }))
    ),
    Effect.provideService(PickedFile.Format, importer.sourceFileFormat)
  )
}

/** The order of file sets by their first picked file's place among `files`, the picks their format claimed. */
const firstPickedFileOrder = <K extends FormatKind>(
  files: readonly PickedFile.Type[]
): Order.Order<FileSet.Of<K>> =>
  Order.mapInput(Order.number, ({ pickedFiles }: FileSet.Of<K>) => {
    const { id } = Arr.headNonEmpty(pickedFiles)
    return files.findIndex((file) => file.id === id)
  })

/**
 * Every file set of one format's decode, in the order of their first picked
 * files: each set it decoded as Place finishes it, each set it rejected
 * `Unreadable`, all read under `settings`.
 *
 * @param importer - The format's importer, whose source-file format and
 *   hooks Place runs
 * @param settings - The format's settings, as its decode ran under them
 * @param decoded - The format's decode, as its `decode` returned it, of
 *   picked files that carry their content hashes, each source file minted
 *   under its own
 * @returns The format's file sets, never failing. The picks its `groupBy`
 *   put in no file set are in none of them: they are `decoded`'s
 *   `unreadableFiles`.
 *
 * @remarks
 * File sets are finished concurrently and each on its own, so one Place
 * cannot finish leaves the others read.
 */
const fileSetsOf = <K extends FormatKind>(
  importer: PlacingFormat,
  settings: FormatSettings[K],
  decoded: FormatDecode.Decoded<K, PickedFile.WithContentHash>
): Effect.Effect<readonly FileSet.Of<K>[]> =>
  Effect.map(
    Effect.forEach(
      decoded.fileSets,
      (fileSet) => finishedFileSetOf(importer, settings, decoded.format, fileSet),
      { concurrency: 'unbounded' }
    ),
    (finished) =>
      Arr.sort(
        [
          ...finished,
          ...decoded.unreadableFileSets.map(({ pickedFiles, error }) =>
            FileSet.unreadable({ format: decoded.format, pickedFiles, settings, error })
          ),
        ],
        firstPickedFileOrder<K>(decoded.files)
      )
  )

export { fileSetsOf }
