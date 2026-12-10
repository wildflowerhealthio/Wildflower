/**
 * A planned batch: the batch as read, and its plan. Beside them, what is
 * read off a batch as read: every copy it brings, and every note of a file
 * set.
 *
 * @packageDocumentation
 */
import type { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import type {
  FileImporter,
  FileSetNote,
  FormatDecode,
} from '@wildflowerhealthio/importer-fundamentals'
import { type DateTime, Option, pipe } from 'effect'

import type { FormatKind } from '../../formats/index.ts'
import * as FileSet from '../batch/file-set.ts'
import type { UnrecognizedFile } from '../batch/unrecognized-file.ts'
import * as FileSetOrigin from '../records/file-set-origin.ts'
import type * as PlacedResource from '../records/placed-resource.ts'
import type * as ImportPlan from './import-plan.ts'

/** A batch as read: its file sets, the picks in none, and when it was first read. */
interface BatchAsRead {
  /** Every file set, read or unreadable, in plan order. Each holds the settings it was read under. */
  readonly fileSets: readonly FileSet.Type[]
  /** The picks a format claimed that are in no file set (its `groupBy` rejected them), in pick order. */
  readonly unreadableFiles: readonly FormatDecode.UnreadableFile[]
  /** The picks no registered format claimed, in pick order. */
  readonly unrecognizedFiles: readonly UnrecognizedFile[]
  /**
   * When the files were first read. A person's name in use is judged at
   * this instant, so the page names a person the same way after a read
   * again.
   */
  readonly readAt: DateTime.Utc
}

/**
 * A batch as read, and its plan. Each choice of the reviewer gives a new
 * one. From Reviewing to Done, the import holds it in the review the
 * Review machine makes of it.
 */
interface PlannedBatch extends BatchAsRead {
  readonly plan: ImportPlan.Type
}

/** Every copy the file sets of `batch` bring, their records file set by file set: the import plan's order. */
const copiesOf = ({ fileSets }: Pick<BatchAsRead, 'fileSets'>): readonly PlacedResource.Type[] =>
  fileSets.flatMap(FileSet.recordsOf)

/** The registry surface {@link notesOf} reads: each format's `notesAcrossFileSets`. */
type NotesRegistry = {
  readonly [K in FormatKind]: Pick<FileImporter.Type<unknown, K, unknown>, 'notesAcrossFileSets'>
}

/** The resources of `fileSet`'s records. */
const resourcesOf = ({ records }: FileSet.Read): readonly DetachedResource.Type[] =>
  records.map(({ resource }) => resource)

/**
 * The notes `fileSet` earns from the other file sets of its format in
 * `fileSets` that were read (its format's `notesAcrossFileSets`); none for
 * a format that makes none.
 */
const notesAcrossFileSetsOf = (
  registry: NotesRegistry,
  fileSets: readonly FileSet.Type[],
  fileSet: FileSet.Read
): readonly FileSetNote.Type[] =>
  pipe(
    Option.fromNullable(registry[fileSet.origin.format].notesAcrossFileSets),
    Option.map((notesAcrossFileSets) =>
      notesAcrossFileSets(
        resourcesOf(fileSet),
        fileSets
          .filter(FileSet.isRead)
          .filter(
            ({ origin }) =>
              origin.format === fileSet.origin.format &&
              !FileSetOrigin.equivalence(origin, fileSet.origin)
          )
          .map(resourcesOf)
      )
    ),
    Option.getOrElse((): readonly FileSetNote.Type[] => [])
  )

/**
 * Every note of `fileSet` in `batch`: those its decode left, then those its
 * format makes of the batch's file sets together (`notesAcrossFileSets`).
 * None for a file set that could not be read.
 *
 * @remarks
 * The one reader of a file set's notes. A note about several file sets is
 * not held by any of them: it is made here, from the file sets as they
 * stand, so a file set read again cannot leave another's stale.
 */
const notesOf = (
  registry: NotesRegistry,
  batch: Pick<BatchAsRead, 'fileSets'>,
  fileSet: FileSet.Type
): readonly FileSetNote.Type[] =>
  FileSet.isRead(fileSet)
    ? [...fileSet.notes, ...notesAcrossFileSetsOf(registry, batch.fileSets, fileSet)]
    : []

export { copiesOf, notesOf }
export type { BatchAsRead, NotesRegistry, PlannedBatch }
