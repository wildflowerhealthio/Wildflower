/**
 * Summary files: the files the top of the import plan lists, one line per
 * file set, then one per picked file nothing was read from, then one per
 * picked file skipped as the same file as an earlier one, and how many
 * files were picked.
 *
 * @packageDocumentation
 */
import { type BatchAsRead, FileSet, fileSetWithId } from '@wildflowerhealthio/importer-core/domain'
import type { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import { FormatDecode, type PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Number as Num, Predicate } from 'effect'

import { fileSetLinesOf } from '../file-set-lines.ts'
import {
  NOT_RECOGNISED_LINE,
  skippedAsSameFileLine,
  UNREADABLE_LINE,
} from '../wording/plan-text.ts'

/** One file's line: its title and what became of it, and whether nothing could be read from it. */
interface FileLine {
  /** Its React key, which no other line shares. */
  readonly key: string
  readonly title: string
  readonly line: string
  readonly failed: boolean
}

/** The line of `pickedFile`, under `format`, that nothing could be read from: `line` says why. */
const failedFileLineOf = (line: string, format: string, pickedFile: PickedFile.Type): FileLine => ({
  key: FormatDecode.makeFileId(format, pickedFile),
  title: pickedFile.fileName,
  line,
  failed: true,
})

/** One line per picked file that could not be read: those in no file set, then each picked file of each file set that could not be read. */
const unreadableFileLinesOf = ({ fileSets, unreadableFiles }: BatchAsRead): readonly FileLine[] => [
  ...unreadableFiles.map(({ format, pickedFile }) =>
    failedFileLineOf(UNREADABLE_LINE, format, pickedFile)
  ),
  ...fileSets
    .filter(Predicate.not(FileSet.isRead))
    .flatMap(({ format, pickedFiles }) =>
      pickedFiles.map((pickedFile) => failedFileLineOf(UNREADABLE_LINE, format, pickedFile))
    ),
]

/**
 * How many files were picked: those of every file set a record came from,
 * every file that could not be read, every file no format recognised, and
 * every file skipped as the same file as an earlier one.
 */
const pickedFileCountOf = (totals: PlanTotals.Type, batch: BatchAsRead): number =>
  Num.sumAll([
    ...totals.fileSets.map(({ fileSetId }) => fileSetWithId(batch, fileSetId).pickedFiles.length),
    unreadableFileLinesOf(batch).length,
    batch.unrecognizedFiles.length,
    batch.duplicateFiles.length,
  ])

/**
 * The lines of the picked files: one per file set of `totals` with what its
 * records became, then one per file of `batch` that could not be read,
 * then one per file no format recognised, then one per file skipped as the
 * same file as an earlier one, naming that one.
 */
const fileLinesFromBatch = (totals: PlanTotals.Type, batch: BatchAsRead): readonly FileLine[] => [
  ...fileSetLinesOf(totals, batch).map(({ key, title, line }): FileLine => ({
    key,
    title: title.fileNames,
    line,
    failed: false,
  })),
  ...unreadableFileLinesOf(batch),
  ...batch.unrecognizedFiles.map((pickedFile) =>
    failedFileLineOf(NOT_RECOGNISED_LINE, 'unrecognized', pickedFile)
  ),
  ...batch.duplicateFiles.map(({ pickedFile, sameFileAs }): FileLine => ({
    key: FormatDecode.makeFileId('duplicate', pickedFile),
    title: pickedFile.fileName,
    line: skippedAsSameFileLine(sameFileAs.fileName),
    failed: false,
  })),
]

export { fileLinesFromBatch, pickedFileCountOf }
export type { FileLine }
