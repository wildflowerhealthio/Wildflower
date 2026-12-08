/**
 * Summary files: the files the top of the import plan lists, one line per
 * file set, then one per picked file nothing was read from, and how many
 * files were picked.
 *
 * @packageDocumentation
 */
import type { BatchCopies } from '@wildflowerhealthio/importer-core/domain'
import type { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'
import { Number as Num } from 'effect'

import { fileSetLine, NOT_RECOGNISED_LINE, UNREADABLE_LINE } from '../wording/plan-text.ts'

/** One file's line: its title and what became of it, and whether nothing could be read from it. */
interface FileLine {
  /** Its React key, which no other line shares. */
  readonly key: string
  readonly title: string
  readonly line: string
  readonly failed: boolean
}

/**
 * How many files were picked: those of every file set a record came from,
 * every file that could not be read, and every file no format recognised.
 */
const pickedFileCountOf = (totals: PlanTotals.Type, batchCopies: BatchCopies): number =>
  Num.sumAll([
    ...totals.fileSets.map(({ origin }) => origin.pickedFiles.length),
    ...batchCopies.formats.map(({ unreadableFiles }) => unreadableFiles.length),
    batchCopies.unrecognizedFiles.length,
  ])

/**
 * The lines of the picked files: one per file set of `totals` with what its
 * records became, then one per file of `batchCopies` that could not be read,
 * then one per file no format recognised.
 */
const fileLinesFromBatch = (
  totals: PlanTotals.Type,
  batchCopies: BatchCopies
): readonly FileLine[] => [
  ...totals.fileSets.map(({ origin, counts }): FileLine => ({
    key: FormatDecode.makeId(origin.format, origin.pickedFiles),
    title: FormatDecode.titleOf(origin.pickedFiles),
    line: fileSetLine(counts),
    failed: false,
  })),
  ...batchCopies.formats.flatMap(({ unreadableFiles }) =>
    unreadableFiles.map((file): FileLine => ({
      key: file.id,
      title: file.title,
      line: UNREADABLE_LINE,
      failed: true,
    }))
  ),
  ...batchCopies.unrecognizedFiles.map((file): FileLine => ({
    key: file.id,
    title: file.title,
    line: NOT_RECOGNISED_LINE,
    failed: true,
  })),
]

export { fileLinesFromBatch, pickedFileCountOf }
export type { FileLine }
