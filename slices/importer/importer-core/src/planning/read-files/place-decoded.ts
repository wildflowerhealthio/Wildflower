import {
  type AdoptedFileSet,
  type DecodedFileSet,
  type FileImporter,
  type FileSetRow,
  MetaSource,
  PickedFile,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Effect, Function, Option, Order, type ParseResult, Schema } from 'effect'

/**
 * The parts of Place that the import plan's file sets (`fileSetsOf`) run
 * over each file set of a format's decode: mint a source file for every
 * picked file, and link and stamp `meta.source`.
 *
 * @remarks
 * Per set, {@link mintSourceFiles} mints a source file for every picked file
 * (`PickedFile.FromDocumentReference`'s encode, its `masterIdentifier` what the
 * picked file identified itself as), and {@link linkAndStamp} runs the
 * format's `linkSourceFile` over every source file and its
 * `linkToSourceFiles` over every record, then stamps every record's
 * `meta.source` with the set's representative source file.
 *
 * @packageDocumentation
 */

/** What Place reads off a format's importer: its source-file constants and hooks. */
type PlacingFormat = Pick<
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
interface LinkedFileSet<TRow extends FileSetRow.Type> {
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
 * picked any way round, come out as identical resources.
 */
const linkAndStamp = <TRow extends FileSetRow.Type>(
  importer: PlacingFormat,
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

export { linkAndStamp, mintSourceFiles }
export type { PlacingFormat }
