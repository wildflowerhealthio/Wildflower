import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  type DecodedFileSet,
  type FileImporter,
  MetaSource,
  PickedFile,
  SectionedList,
  type FileSetId,
} from '@wildflowerhealthio/importer-fundamentals'
import {
  Array as Arr,
  type DateTime,
  Effect,
  Function,
  Option,
  Order,
  type ParseResult,
  pipe,
} from 'effect'

import { FileSetRecord } from '../../domain/index.ts'
import type { FormatKind } from '../../formats/index.ts'

/**
 * The parts of Place that the import plan's file sets (`fileSetsOf`) run
 * over each file set of a format's decode: mint a source file for every
 * picked file, and link and stamp `meta.source`.
 *
 * @remarks
 * Per set, {@link mintSourceFiles} mints a source file for every picked file
 * (`PickedFile.mintSourceFile`, under the content hash the picked file
 * carries, its `masterIdentifier` what the picked file identified itself
 * as), and {@link linkAndStamp} runs the format's `linkSourceFile` over
 * every source file and its `linkToSourceFiles` over every record, then
 * stamps every record's `meta.source` with the set's representative source
 * file, and gives the set's file-set records.
 *
 * @packageDocumentation
 */

// SKETCH (source files).
// This file goes. `mintSourceFiles` is the decode's work now, `linkAndStamp`'s
// two hooks are gone, and so is its stamp: no step writes `meta` on a
// format's records after its decode. What is left of Place in `placeFileSet`
// is what it does for every record: give each its provisional id
// (`DecodedFileSet.recordsWithProvisionalIdsOf`) and make its file-set record
// (`FileSetRecord.fromRecordWithProvisionalId`).
//
// `meta.source` is written by each decode, on the records it chooses
// (`MetaSource.stamp`), naming a source file of the set by the literal it
// will be written under (`MetaSource.referenceTo`). The plan already reads
// that as a reference (`RecordKeyIndex`) and lands it
// (`ReferenceTable.withSourceLanded`). That function gains its missing case:
// when the source file is not added, the record is written with no
// `meta.source`, where today it would keep a literal nothing is stored
// under. The "representative" rule goes (a record read from many files named
// the source file with the smallest id); DICOM's decode says which file.
/** What Place reads off a format's importer: its source-file constants and hooks. */
type PlacingFormat = Pick<
  FileImporter.Type<unknown, string, unknown>,
  'sourceFileFormat' | 'linkSourceFile' | 'linkToSourceFiles'
>

/**
 * The source file each picked file of `fileSet` is stored as, minted under
 * its content hash (`PickedFile.mintSourceFile`), carrying what the picked
 * file identified itself as (`DecodedFileSet.PickedFileIdentity`) as its
 * `masterIdentifier`, which is what a format's `linkToSourceFiles` matches a
 * record's own identifiers against.
 */
const mintSourceFiles = (
  fileSet: DecodedFileSet.Type<PickedFile.WithContentHash>
): Effect.Effect<
  Arr.NonEmptyReadonlyArray<FileImporter.PickedSourceFile>,
  ParseResult.ParseError,
  PickedFile.Format
> =>
  Effect.all(
    Arr.map(fileSet.pickedFiles, ({ pickedFile, identifiedAs }) =>
      Effect.map(PickedFile.mintSourceFile(pickedFile), (sourceFile) => ({
        pickedFile,
        sourceFile: { ...sourceFile, masterIdentifier: Option.getOrNull(identifiedAs) },
      }))
    ),
    { concurrency: 'unbounded' }
  )

/**
 * A record's resource under its provisional id, every reference as
 * decoded: what the format's hooks read and link.
 */
const resourceUnderProvisionalId = ({
  resource,
  provisionalId,
}: DecodedFileSet.RecordWithProvisionalId): FhirResourceWithId => ({
  ...resource,
  id: provisionalId.id,
})

/**
 * Link and stamp one set, and give its file-set records: the format's
 * `linkSourceFile` over each of its source files with the set's resources,
 * then its `linkToSourceFiles` over every record with each picked file and
 * its linked source file, then every record's `meta.source` stamped with the
 * set's representative.
 *
 * @param importer - The format's importer, whose hooks run
 * @param fileSetId - The id of the set
 * @param fileSetAsOf - The time the set is as of (`DecodedFileSet.asOf`)
 * @param keyPrefix - What every batch-scoped key of the set starts with
 * @param sourceFiles - The set's source files, as {@link mintSourceFiles} minted them
 * @param recordsWithProvisionalIds - The set's records as `DecodedFileSet.recordsWithProvisionalIdsOf`
 *   placed them, their references as decoded
 * @returns The set's file-set records: its source files, then its records in section order
 *
 * @remarks
 * The hooks read each resource under its provisional id, which is how one
 * resource names another; each file-set record holds its resource detached again
 * (`FileSetRecord.fromRecordWithProvisionalId`).
 *
 * `meta.source` names the set's representative: the picked file whose source
 * file id is lexicographically smallest. A source file's id is a content hash
 * of the file's bytes and name, so the smallest of them is a fact about the set
 * and not about the order it was picked in, which is what makes the same study,
 * picked any way round, come out as identical resources.
 */
const linkAndStamp = (
  importer: PlacingFormat,
  fileSetId: FileSetId.Type<FormatKind>,
  fileSetAsOf: Option.Option<DateTime.Utc>,
  keyPrefix: string,
  sourceFiles: Arr.NonEmptyReadonlyArray<FileImporter.PickedSourceFile>,
  recordsWithProvisionalIds: SectionedList.Type<DecodedFileSet.RecordWithProvisionalId>
): Effect.Effect<readonly FileSetRecord.Type[], FileImporter.SourceFileNotFound> =>
  Effect.gen(function* () {
    const fileSetResources = SectionedList.map(
      recordsWithProvisionalIds,
      resourceUnderProvisionalId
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
    const finishedRecords = yield* Effect.forEach(
      SectionedList.rows(recordsWithProvisionalIds),
      (recordAndId) =>
        pipe(
          recordAndId,
          resourceUnderProvisionalId,
          (resource) => linkToSourceFiles(resource, linked),
          Effect.map((linkedResource) => MetaSource.stamp(linkedResource, representative)),
          Effect.map((stampedResource) =>
            FileSetRecord.fromRecordWithProvisionalId(
              fileSetId,
              fileSetAsOf,
              keyPrefix,
              recordAndId,
              stampedResource
            )
          )
        )
    )
    return [
      ...linked.map((sourceFile) =>
        FileSetRecord.fromSourceFile(fileSetId, fileSetAsOf, sourceFile)
      ),
      ...finishedRecords,
    ]
  })

export { linkAndStamp, mintSourceFiles }
export type { PlacingFormat }
