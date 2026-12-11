import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  type DecodedFileSet,
  type FileImporter,
  type FormatDecode,
  MetaSource,
  PickedFile,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Effect, Function, Option, Order, type ParseResult, Schema } from 'effect'

import { PlacedResource } from '../../domain/index.ts'
import type { FormatKind } from '../../formats/index.ts'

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
 * `meta.source` with the set's representative source file, and gives the
 * set's copies.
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

/**
 * One placed record beside its resource under its provisional id: what the
 * format's hooks read and link.
 */
interface RecordUnderProvisionalId {
  readonly placed: DecodedFileSet.PlacedRecord
  readonly resource: FhirResourceWithId
}

/** `placed` beside its resource under its provisional id, every reference as decoded. */
const underProvisionalId = (placed: DecodedFileSet.PlacedRecord): RecordUnderProvisionalId => ({
  placed,
  resource: { ...placed.record.resource, id: placed.provisionalId.id },
})

/**
 * Link and stamp one set, and give its copies: the format's
 * `linkSourceFile` over each of its source files with the set's resources,
 * then its `linkToSourceFiles` over every record with each picked file and
 * its linked source file, then every record's `meta.source` stamped with the
 * set's representative.
 *
 * @param importer - The format's importer, whose hooks run
 * @param fileSetId - The id of the set
 * @param keyPrefix - What every importer-assigned key of the set starts with
 * @param sourceFiles - The set's source files, as {@link mintSourceFiles} minted them
 * @param placedRecords - The set's records as `DecodedFileSet.placedRecordsOf`
 *   placed them, their references as decoded
 * @returns The set's copies: its source files, then its records in section order
 *
 * @remarks
 * The hooks read each resource under its provisional id, which is how one
 * resource names another; each copy holds its resource detached again
 * (`PlacedResource.fromPlacedRecord`).
 *
 * `meta.source` names the set's representative: the picked file whose source
 * file id is lexicographically smallest. A source file's id is a content hash
 * of the file's bytes and name, so the smallest of them is a fact about the set
 * and not about the order it was picked in, which is what makes the same study,
 * picked any way round, come out as identical resources.
 */
const linkAndStamp = (
  importer: PlacingFormat,
  fileSetId: FormatDecode.Id<FormatKind>,
  keyPrefix: string,
  sourceFiles: Arr.NonEmptyReadonlyArray<FileImporter.PickedSourceFile>,
  placedRecords: SectionedList.Type<DecodedFileSet.PlacedRecord>
): Effect.Effect<readonly PlacedResource.Type[], FileImporter.SourceFileNotFound> =>
  Effect.gen(function* () {
    const recordsUnderProvisionalIds = SectionedList.map(placedRecords, underProvisionalId)
    const fileSetResources = SectionedList.map(
      recordsUnderProvisionalIds,
      ({ resource }) => resource
    )
    const linkSourceFile = importer.linkSourceFile ?? Function.identity
    const linked = Arr.map(sourceFiles, ({ pickedFile, sourceFile }) => ({
      pickedFile,
      sourceFile: linkSourceFile(sourceFile, fileSetResources),
    }))

    const representative = MetaSource.makeReference(
      Arr.min(
        Arr.map(linked, ({ sourceFile }) => sourceFile.id),
        Order.string
      )
    )
    const linkToSourceFiles = importer.linkToSourceFiles ?? Effect.succeed
    const recordCopies = yield* Effect.forEach(
      SectionedList.rows(recordsUnderProvisionalIds),
      ({ placed, resource }) =>
        Effect.map(linkToSourceFiles(resource, linked), (linkedResource) =>
          PlacedResource.fromPlacedRecord(
            fileSetId,
            keyPrefix,
            placed,
            MetaSource.stamp(linkedResource, representative)
          )
        )
    )
    return [
      ...linked.map((sourceFile) => PlacedResource.fromSourceFile(fileSetId, sourceFile)),
      ...recordCopies,
    ]
  })

export { linkAndStamp, mintSourceFiles }
export type { PlacingFormat }
