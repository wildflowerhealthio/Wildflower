import {
  AdoptedFileSet,
  DecodedFileSet,
  type FileImporter,
  FiledSourceFile,
  FormatDecode,
  MetaSource,
  PickedFile,
  type ReviewRow,
  Section,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Effect, Function, Option, type ParseResult } from 'effect'

import type * as ReviewGroup from './review-group.ts'

/**
 * The import stage: one format's decode, file set by file set, made the
 * device's own. The one place a record is adopted, a source file is minted
 * and `meta.source` is stamped.
 *
 * @remarks
 * Per set, {@link importFileSet} adopts its records under review keys
 * prefixed by the set's first picked file (`DecodedFileSet.adopt`: a keyed record under the id its key derives, a
 * keyless one under a minted id, each logical reference to a record of the set
 * resolved to a literal one, a dispense with no subject filed on its
 * prescription's), mints each picked file's source files, one for each
 * patient the set names (`FiledSourceFile.mintAll`, its `masterIdentifier`
 * what the picked file identified itself as), runs the format's
 * `linkSourceFile` over every source file and its `linkToSourceFiles` over
 * every record, stamps every record's `meta.source` with the representative
 * source file of its patient, and leads with the source files as the set's
 * own section. Each set's records are keyed as they are: nothing is
 * de-duplicated across sets or files.
 *
 * @packageDocumentation
 */

/** What the import stage reads off a format's importer: its source-file constants and hooks. */
type ImportingFormat = Pick<
  FileImporter.Type<unknown, string, unknown>,
  'sourceFileFormat' | 'linkSourceFile' | 'linkToSourceFiles'
>

/** The section title one picked file's source file is reviewed under. */
const SOURCE_FILE_SECTION_TITLE = 'Source file'

/** The section title several source files read together are reviewed under. */
const SOURCE_FILES_SECTION_TITLE = 'Source files'

/** The review key of a source file row, stable across a settings re-decode. */
const sourceFileKey = (file: PickedFile.Type): string =>
  `${FormatDecode.keyPrefix(file)}source-file/${file.fileName}`

/** The review key of a source file row: its picked file's, and its patient's when it is filed under one. */
const filedSourceFileKey = ({ pickedFile, patient }: FiledSourceFile.Type): string =>
  Option.match(patient, {
    onNone: () => sourceFileKey(pickedFile),
    onSome: ({ reviewKey }) => `${sourceFileKey(pickedFile)}/for/${reviewKey}`,
  })

/**
 * The title of a source file row: the file's name, and whose it is when the
 * file is stored for several people.
 */
const filedSourceFileTitle =
  (isStoredForSeveral: boolean) =>
  ({ pickedFile, patient }: FiledSourceFile.Type): string =>
    Option.match(patient, {
      onSome: ({ title }) =>
        isStoredForSeveral ? `${pickedFile.fileName}, for ${title}` : pickedFile.fileName,
      onNone: () => pickedFile.fileName,
    })

/**
 * Import one file set: adopt its records, mint its picked files' source files,
 * let the format link each source file to the records and each record to the
 * source files, stamp, and lead with the source files it is about to store.
 *
 * @remarks
 * A picked file is stored as one source file for each `Patient` the set
 * decoded to, its `subject` that patient, or as one with no `subject` when the
 * set names no patient (`FiledSourceFile.mintAll`). After the format's
 * `linkSourceFile`, each also names in `context.related` the practitioners
 * its patient's records name (`FiledSourceFile.relatedToPractitioners`).
 *
 * A source file carries what its picked file identified itself as
 * (`DecodedFileSet.PickedFileIdentity`) as its `masterIdentifier`, which is
 * what a format's `linkToSourceFiles` matches a record's own identifiers
 * against.
 *
 * `meta.source` names the representative among the source files of the
 * record's own patient, or of the whole set for a record about no patient
 * (`FiledSourceFile.sourceOf`).
 */
const importFileSet = (
  importer: ImportingFormat,
  fileSet: DecodedFileSet.Type
): Effect.Effect<
  AdoptedFileSet.Type,
  ParseResult.ParseError | FileImporter.SourceFileNotFound,
  PickedFile.Format
> =>
  Effect.gen(function* () {
    const adopted = yield* DecodedFileSet.adopt(
      fileSet,
      FormatDecode.keyPrefix(fileSet.pickedFiles[0].pickedFile)
    )

    const linkSourceFile = importer.linkSourceFile ?? Function.identity
    const minted = yield* Effect.forEach(
      fileSet.pickedFiles,
      (picked) => FiledSourceFile.mintAll(adopted, picked),
      { concurrency: 'unbounded' }
    )
    // Which patient a source file is filed under is the stage's to say, so
    // the `subject` a hook returns is not read.
    const linked = Arr.map(Arr.flatten(minted), (filed) =>
      FiledSourceFile.relatedToPractitioners(adopted)({
        ...filed,
        sourceFile: {
          ...linkSourceFile(filed.sourceFile, adopted),
          subject: filed.sourceFile.subject,
        },
      })
    )
    const pickedSourceFiles = Arr.map(
      linked,
      ({ pickedFile, sourceFile }): FileImporter.PickedSourceFile => ({ pickedFile, sourceFile })
    )

    const linkToSourceFiles = importer.linkToSourceFiles ?? Effect.succeed
    const linkedToSourceFiles = yield* SectionedList.forEach(adopted.sectionedList, (row) =>
      Effect.map(linkToSourceFiles(row.resource, pickedSourceFiles), (resource) => ({
        ...row,
        resource,
      }))
    )
    const stamped = MetaSource.stampAdopted(
      { sectionedList: linkedToSourceFiles, notes: adopted.notes },
      FiledSourceFile.sourceOf(linked)
    )

    const titleOf = filedSourceFileTitle(linked.length > fileSet.pickedFiles.length)
    const sourceFileRows = linked.map((filed): ReviewRow.Type => ({
      reviewKey: filedSourceFileKey(filed),
      title: titleOf(filed),
      isImplied: false,
      resource: filed.sourceFile,
    }))
    // Their own section ahead of what was read out of them, so the reviewer
    // sees what is about to be stored before what it yielded.
    const title =
      sourceFileRows.length === 1 ? SOURCE_FILE_SECTION_TITLE : SOURCE_FILES_SECTION_TITLE
    return {
      ...stamped,
      sectionedList: SectionedList.prepend(
        stamped.sectionedList,
        Section.make(title, sourceFileRows)
      ),
    }
  })

/**
 * Import one format's decode: every file set through {@link importFileSet},
 * merged into the format's one review group, which holds the picks the
 * format's decode read (`decoded.files`).
 *
 * @param importer - The format's importer, whose source-file constants and
 *   hooks the import reads
 * @param decoded - The format's decode, as its `decode` returned it
 * @returns The format's review group, never failing
 *
 * @remarks
 * Sets are imported concurrently and each is independent: one whose source file
 * cannot be built, or whose records name a file none of its picked files
 * identifies as (`FileImporter.SourceFileNotFound`), yields an
 * `unreadableFiles` row per picked file, after the
 * rows the decode already reported, while the rest stay reviewable. It provides
 * the `PickedFile.Format` service from the importer's `sourceFileFormat`
 * internally, so nothing it returns carries a requirement.
 */
const importDecoded = <TFormat extends string>(
  importer: ImportingFormat,
  decoded: FormatDecode.Decoded<TFormat>
): Effect.Effect<ReviewGroup.Type> =>
  Effect.partition(
    decoded.fileSets,
    (fileSet) =>
      Effect.mapError(importFileSet(importer, fileSet), (error) =>
        fileSet.pickedFiles.map(({ pickedFile }) =>
          FormatDecode.makeUnreadableFile(decoded.format, pickedFile, error)
        )
      ),
    { concurrency: 'unbounded' }
  ).pipe(
    Effect.map(([rejected, imported]): ReviewGroup.Type => ({
      ...AdoptedFileSet.concatenateAll(imported),
      unreadableFiles: [...decoded.unreadableFiles, ...rejected.flat()],
      files: decoded.files,
    })),
    Effect.provideService(PickedFile.Format, importer.sourceFileFormat)
  )

export { importDecoded }
export type { ImportingFormat }
