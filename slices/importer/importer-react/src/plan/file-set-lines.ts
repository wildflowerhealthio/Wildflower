/**
 * File set lines: one line per file set of a plan, its files' title and what
 * its records become, as the summary card lists them over the plan and
 * Import complete lists them once it is written.
 *
 * @packageDocumentation
 */
import type { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'

import { fileSetLine } from './wording/plan-text.ts'

/** One file set's line: its files' title and what its records become. */
interface FileSetLine {
  /** Its React key, which no other file set's line shares. */
  readonly key: string
  /** The files' title: their names, in pick order. */
  readonly title: string
  /** What its records become: "69 records · 12 new · 2 updated · 55 linked". */
  readonly line: string
}

/** The line of each file set of `totals`, in its order. */
const fileSetLinesOf = (totals: PlanTotals.Type): readonly FileSetLine[] =>
  totals.fileSets.map(({ origin, counts }) => ({
    key: FormatDecode.makeId(origin.format, origin.pickedFiles),
    title: FormatDecode.titleOf(origin.pickedFiles),
    line: fileSetLine(counts),
  }))

export { fileSetLinesOf }
export type { FileSetLine }
