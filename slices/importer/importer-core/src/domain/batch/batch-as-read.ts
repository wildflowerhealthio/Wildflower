/**
 * A batch as read: what Batch, Decode and Place give of the picks of one
 * go.
 *
 * @remarks
 * A sketch for review: types and signatures, no bodies. It replaces
 * `BatchAsRead` in `domain/plan/planned-batch.ts`, and with it
 * `BatchCopies` and `FormatCopies`; `PlannedBatch` still extends it with
 * the plan.
 *
 * `FileSetRecord` is `PlacedResource` under the name #1589 gives it.
 *
 * @packageDocumentation
 */
import type { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'
import type { DateTime } from 'effect'

import type { FormatKind } from '../../formats/index.ts'
import type * as FileSetRecord from '../records/placed-resource.ts'
import type * as FileSet from './file-set.ts'
import type { UnrecognizedFile } from './unrecognized-file.ts'

/**
 * A batch as read: its file sets, the picks that are in none, and when its
 * files were first read. Each file set holds the settings it was read
 * under; the batch holds no settings of its own.
 */
interface BatchAsRead {
  /**
   * Every file set of the batch, read or unreadable, in plan order: format
   * by format in registry order, each format's file sets in the order of
   * their first picks.
   */
  readonly fileSets: readonly FileSet.Type[]
  /**
   * The picks a format claimed that state no file set (a DICOM file whose
   * header cannot be parsed), in pick order. Which file set a pick is in
   * does not depend on settings, so no setting makes one of these readable.
   */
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

/** Every file-set record of the batch, file set by file set: plan order, and what Group takes (today's `copiesOf`). */
declare const recordsOf: (batch: BatchAsRead) => readonly FileSetRecord.Type[]

/** The batch's file sets of `format`, in plan order: the file sets "Apply to all" sets. */
declare const fileSetsOfFormat: <K extends FormatKind>(
  batch: BatchAsRead,
  format: K
) => readonly FileSet.Of<K>[]

/**
 * `batch` with each of `readAgain` in the place of the file set of the same
 * origin. Every other file set, both lists of files and `readAt` stay.
 */
declare const withFileSetsReadAgain: (
  batch: BatchAsRead,
  readAgain: readonly FileSet.Type[]
) => BatchAsRead

export { fileSetsOfFormat, recordsOf, withFileSetsReadAgain }
export type { BatchAsRead }
