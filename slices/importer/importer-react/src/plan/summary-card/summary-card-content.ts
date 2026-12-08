/**
 * Summary card content: what the top of the import plan says of the plan's
 * counts and the files picked.
 *
 * @packageDocumentation
 */
import type { BatchCopies } from '@wildflowerhealthio/importer-core/domain'
import { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'
import { Number as Num, Option } from 'effect'

import {
  fileSetLine,
  NOT_RECOGNISED_LINE,
  openLine,
  summaryTitle,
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

/** Every part of the summary card. */
interface Type {
  /** "47 records from 3 files" (`summaryTitle`). */
  readonly title: string
  readonly create: number
  readonly update: number
  readonly linkToExisting: number
  readonly needsDecision: number
  /** "2 open" while any record has no choice; `None` while every one has. */
  readonly open: Option.Option<string>
  /** One per file set, then one per picked file nothing was read from. */
  readonly files: readonly FileLine[]
}

/**
 * How many files were picked: those of every file set a record came from,
 * every file that could not be read, and every file no format recognised.
 */
const pickedFilesIn = (totals: PlanTotals.Type, batchCopies: BatchCopies): number =>
  Num.sumAll([
    ...totals.fileSets.map(({ origin }) => origin.pickedFiles.length),
    ...batchCopies.formats.map(({ unreadableFiles }) => unreadableFiles.length),
    batchCopies.unrecognizedFiles.length,
  ])

/** What the summary card says of `totals`, the plan's counts, and `batchCopies`, the picked files as read. */
const of = (totals: PlanTotals.Type, batchCopies: BatchCopies): Type => {
  const { overall } = totals
  const open = overall.byLabel.Open
  return {
    title: summaryTitle(PlanTotals.recordsOf(overall), pickedFilesIn(totals, batchCopies)),
    create: overall.byLabel.Create,
    update: overall.byLabel.Update,
    linkToExisting: overall.byLabel.LinkToExisting,
    needsDecision: overall.needsDecision,
    open: Option.liftPredicate(openLine(open), () => open > 0),
    files: [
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
    ],
  }
}

export { of }
export type { FileLine }
