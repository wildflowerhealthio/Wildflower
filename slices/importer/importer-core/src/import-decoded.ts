import {
  type AdoptedFileSet,
  type DecodedFileSet,
  type FileImporter,
  FormatDecode,
  MetaSource,
  PickedFile,
  type ReviewRow,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Effect, Function, Option, Order, type ParseResult, Schema } from 'effect'

/**
 * The import stage's steps, which the import plan's copies (`fileCopiesOf`)
 * run over each file set of a format's decode: mint a source file for every
 * picked file, link and stamp `meta.source`, and read a set it cannot finish
 * as unreadable rows.
 *
 * @remarks
 * Per set, {@link mintSourceFiles} mints a source file for every picked file
 * (`PickedFile.FromDocumentReference`'s encode, its `masterIdentifier` what the
 * picked file identified itself as), and {@link linkAndStamp} runs the
 * format's `linkSourceFile` over every source file and its
 * `linkToSourceFiles` over every record, then stamps every record's
 * `meta.source` with the set's representative source file.
 * {@link finishEachFileSet} runs a step over every set of a decode, each on
 * its own.
 *
 * @packageDocumentation
 */

/** What the import stage reads off a format's importer: its source-file constants and hooks. */
type ImportingFormat = Pick<
  FileImporter.Type<unknown, string, unknown>,
  'sourceFileFormat' | 'linkSourceFile' | 'linkToSourceFiles'
>

/** A picked file's source file, as `PickedFile.FromDocumentReference` stores it. */
const sourceFileOf = Schema.encode(PickedFile.FromDocumentReference)

/**
 * The source file each picked file of `fileSet` is stored as, minted
 * (`PickedFile.FromDocumentReference`'s encode), carrying what the picked
 * file identified itself as (`DecodedFileSet.PickedFileIdentity`) as its
 * `masterIdentifier`, which is what a format's `linkToSourceFiles` matches a
 * record's own identifiers against.
 */
const mintSourceFiles = (
  fileSet: DecodedFileSet.Type
): Effect.Effect<
  Arr.NonEmptyReadonlyArray<FileImporter.PickedSourceFile>,
  ParseResult.ParseError,
  PickedFile.Format
> =>
  Effect.all(
    Arr.map(fileSet.pickedFiles, ({ pickedFile, identifiedAs }) =>
      Effect.map(sourceFileOf(pickedFile), (sourceFile) => ({
        pickedFile,
        sourceFile: { ...sourceFile, masterIdentifier: Option.getOrNull(identifiedAs) },
      }))
    ),
    { concurrency: 'unbounded' }
  )

/** A set's source files, each linked to its records, beside its records, each linked to its source files and stamped. */
interface LinkedFileSet<TRow extends ReviewRow.Type> {
  readonly sourceFiles: Arr.NonEmptyReadonlyArray<FileImporter.PickedSourceFile>
  readonly records: AdoptedFileSet.Type<TRow>
}

/**
 * Link and stamp one set: the format's `linkSourceFile` over each of its
 * source files with its records, then its `linkToSourceFiles` over every
 * record with each picked file and its linked source file, then every
 * record's `meta.source` stamped with the set's representative.
 *
 * @param importer - The format's importer, whose hooks run
 * @param sourceFiles - The set's source files, as {@link mintSourceFiles} minted them
 * @param records - The set's records under the ids they are written under,
 *   their references resolved or as decoded, as the caller decides
 *
 * @remarks
 * `meta.source` names the set's representative: the picked file whose source
 * file id is lexicographically smallest. A source file's id is a content hash
 * of the file's bytes and name, so the smallest of them is a fact about the set
 * and not about the order it was picked in, which is what makes the same study,
 * picked any way round, import identical resources.
 */
const linkAndStamp = <TRow extends ReviewRow.Type>(
  importer: ImportingFormat,
  sourceFiles: Arr.NonEmptyReadonlyArray<FileImporter.PickedSourceFile>,
  records: AdoptedFileSet.Type<TRow>
): Effect.Effect<LinkedFileSet<TRow>, FileImporter.SourceFileNotFound> =>
  Effect.gen(function* () {
    const linkSourceFile = importer.linkSourceFile ?? Function.identity
    const linked = Arr.map(sourceFiles, ({ pickedFile, sourceFile }) => ({
      pickedFile,
      sourceFile: linkSourceFile(sourceFile, records),
    }))

    const linkToSourceFiles = importer.linkToSourceFiles ?? Effect.succeed
    const linkedToSourceFiles = yield* SectionedList.forEach(records.sectionedList, (row) =>
      Effect.map(linkToSourceFiles(row.resource, linked), (resource) => ({ ...row, resource }))
    )
    const stamped = MetaSource.stampAdopted(
      { sectionedList: linkedToSourceFiles, notes: records.notes },
      MetaSource.makeReference(
        Arr.min(
          Arr.map(linked, ({ sourceFile }) => sourceFile.id),
          Order.string
        )
      )
    )
    return { sourceFiles: linked, records: stamped }
  })

/**
 * The file sets of one format's decode the import stage finished, and a row
 * per picked file it could not read.
 */
interface FinishedFileSets<TFinished> {
  /** What `finishFileSet` made of each set it finished, in decode order. */
  readonly finished: readonly TFinished[]
  /** The rows the decode reported, then a row per picked file of each set it could not finish. */
  readonly unreadableFiles: readonly FormatDecode.UnreadableFile[]
}

/**
 * Finish every file set of one format's decode with `finishFileSet`,
 * concurrently and each on its own.
 *
 * @param importer - The format's importer, whose `sourceFileFormat` is the
 *   `PickedFile.Format` provided to `finishFileSet`
 * @param decoded - The format's decode, as its `decode` returned it
 * @param finishFileSet - What the import stage makes of one set
 * @returns The sets finished, never failing: a set `finishFileSet` fails on
 *   (a source file that cannot be built, a record naming a file none of its
 *   picked files identifies as) is an `unreadableFiles` row per picked file,
 *   after the rows the decode already reported, while the rest are finished
 */
const finishEachFileSet = <TFormat extends string, TFinished>(
  importer: ImportingFormat,
  decoded: FormatDecode.Decoded<TFormat>,
  finishFileSet: (
    fileSet: DecodedFileSet.Type
  ) => Effect.Effect<
    TFinished,
    ParseResult.ParseError | FileImporter.SourceFileNotFound,
    PickedFile.Format
  >
): Effect.Effect<FinishedFileSets<TFinished>> =>
  Effect.partition(
    decoded.fileSets,
    (fileSet) =>
      Effect.mapError(finishFileSet(fileSet), (error) =>
        fileSet.pickedFiles.map(({ pickedFile }) =>
          FormatDecode.makeUnreadableFile(decoded.format, pickedFile, error)
        )
      ),
    { concurrency: 'unbounded' }
  ).pipe(
    Effect.map(([rejected, finished]): FinishedFileSets<TFinished> => ({
      finished,
      unreadableFiles: [...decoded.unreadableFiles, ...rejected.flat()],
    })),
    Effect.provideService(PickedFile.Format, importer.sourceFileFormat)
  )

export { finishEachFileSet, linkAndStamp, mintSourceFiles }
export type { ImportingFormat }
