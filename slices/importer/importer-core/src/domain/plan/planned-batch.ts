/**
 * A planned batch: the batch as read, and its plan. Beside them, what is
 * read off a batch as read: every file-set record it brings, and every note of a file
 * set.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithoutId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  type FileImporter,
  FileSetNote,
  type FormatDecode,
  type PickedFile,
  type FileSetId,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, type DateTime, Option } from 'effect'

import type { FormatKind } from '../../formats/index.ts'
import * as FileSet from '../batch/file-set.ts'
import type * as FileSetRecord from '../records/file-set-record.ts'
import type * as ImportPlan from './import-plan.ts'

/**
 * A pick no format was handed, because it is the same file as an earlier
 * pick of its batch: their bytes are the same, whatever their names.
 */
interface DuplicateFile {
  /** The pick set aside. */
  readonly pickedFile: PickedFile.Type
  /** The earlier pick it is the same file as: the one read. */
  readonly sameFileAs: PickedFile.Type
}

/** A batch as read: its file sets, the picks in none, and when it was first read. */
interface BatchAsRead {
  /** Every file set, read or unreadable, in plan order. Each holds the settings it was read under. */
  readonly fileSets: readonly FileSet.Type[]
  /** The picks a format claimed that are in no file set (its `groupBy` rejected them), in pick order. */
  readonly unreadableFiles: readonly FormatDecode.UnreadableFile[]
  /** The picks no registered format claimed, in pick order. */
  readonly unrecognizedFiles: readonly PickedFile.Type[]
  /** The picks that are the same file as an earlier pick, in pick order: none was read. */
  readonly duplicateFiles: readonly DuplicateFile[]
  /**
   * When the files were first read, in the reader's time zone as it was
   * then (`DateTime.CurrentTimeZone`). A person's name in use is judged at
   * this instant, so the page names a person the same way after a read
   * again, and the page dates an instant by its day in this zone.
   */
  readonly readAt: DateTime.Zoned
}

/**
 * A batch as read, and its plan. Each choice of the reviewer gives a new
 * one. From Reviewing to Done, the import holds it in the review the
 * Review machine makes of it.
 */
interface PlannedBatch extends BatchAsRead {
  readonly plan: ImportPlan.Type
}

/** Every file-set record the file sets of `batch` bring, their records file set by file set: the import plan's order. */
const fileSetRecordsOf = ({
  fileSets,
}: Pick<BatchAsRead, 'fileSets'>): readonly FileSetRecord.Type[] =>
  fileSets.flatMap(FileSet.recordsOf)

/** The registry surface {@link notesOf} reads: each format's `notesAcrossFileSets`. */
type NotesRegistry = {
  readonly [K in FormatKind]: Pick<FileImporter.Type<unknown, K, unknown>, 'notesAcrossFileSets'>
}

/** The resources of `fileSet`'s records. */
const resourcesOf = ({ records }: FileSet.Read): readonly FhirResourceWithoutId[] =>
  records.map(({ resource }) => resource)

/** The file sets of `fileSets` that were read, of `fileSet`'s format, other than `fileSet` itself. */
const otherReadFileSetsOfFormat = (
  fileSets: readonly FileSet.Type[],
  fileSet: FileSet.Read
): readonly FileSet.Read[] =>
  fileSets
    .filter(FileSet.isRead)
    .filter(({ id, format }) => format === fileSet.format && id !== fileSet.id)

/**
 * Every note of `fileSet` in `batch`: those its decode left, then one for
 * each of its answered questions whose answer is unexpected and whose
 * question has a reviewer's note (`FileSetNote.fromUnexpectedAnswer`), then
 * those its format makes of it beside the batch's other file sets
 * (`notesAcrossFileSets`; none for a format that states none). None for a
 * file set that could not be read.
 *
 * @remarks
 * The one reader of a file set's notes. A note about an answered question
 * is not held: it is made here from the answer, which the file set holds
 * once. A note about several file sets is not held by any of them: it is
 * made here, from the file sets as they stand, so a file set read again
 * cannot leave another's stale.
 */
const notesOf = (
  registry: NotesRegistry,
  batch: Pick<BatchAsRead, 'fileSets'>,
  fileSet: FileSet.Type
): readonly FileSetNote.Type[] => {
  if (!FileSet.isRead(fileSet)) return []
  const { notesAcrossFileSets = (): readonly FileSetNote.Type[] => [] } = registry[fileSet.format]
  const others = otherReadFileSetsOfFormat(batch.fileSets, fileSet)
  return [
    ...fileSet.notes,
    ...Arr.filterMap(fileSet.answeredDecodeDiagnosticQuestions, FileSetNote.fromUnexpectedAnswer),
    ...notesAcrossFileSets(resourcesOf(fileSet), others.map(resourcesOf)),
  ]
}

/**
 * The file set of `batch` whose id is `fileSetId`.
 *
 * @throws When `batch` holds no file set of that id, a defect: every id a
 *   batch's records, totals and settings status name is one of its file
 *   sets', and a read again gives each file set back under its id.
 */
const fileSetWithId = (
  batch: Pick<BatchAsRead, 'fileSets'>,
  fileSetId: FileSetId.Type<FormatKind>
): FileSet.Type =>
  Arr.findFirst(batch.fileSets, ({ id }) => id === fileSetId).pipe(
    Option.getOrThrowWith(() => new Error(`The batch holds no file set ${fileSetId}`))
  )

export { fileSetRecordsOf, fileSetWithId, notesOf }
export type { BatchAsRead, DuplicateFile, NotesRegistry, PlannedBatch }
