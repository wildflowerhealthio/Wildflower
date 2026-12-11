/**
 * File set lines: one line per file set of a plan, its title and what its
 * records become, as the summary card lists them over the plan and Import
 * complete lists them once it is written.
 *
 * @packageDocumentation
 */
import { type BatchAsRead, fileSetWithId } from '@wildflowerhealthio/importer-core/domain'
import type { PlanTotals } from '@wildflowerhealthio/importer-core/review'

import { type FileSetTitle, fileSetTitleOf } from './file-set-title.ts'
import { fileSetLine } from './wording/plan-text.ts'

/** One file set's line: its title and what its records become. */
interface FileSetLine {
  /** Its React key, which no other file set's line shares. */
  readonly key: string
  readonly title: FileSetTitle
  /** What its records become: "69 records · 12 new · 2 updated · 55 linked". */
  readonly line: string
}

/** The line of each file set of `totals`, in its order, titled from its file set in `batch`. */
const fileSetLinesOf = (
  totals: PlanTotals.Type,
  batch: Pick<BatchAsRead, 'fileSets'>
): readonly FileSetLine[] =>
  totals.fileSets.map(({ fileSetId, counts }) => ({
    key: fileSetId,
    title: fileSetTitleOf(fileSetWithId(batch, fileSetId)),
    line: fileSetLine(counts),
  }))

export { fileSetLinesOf }
export type { FileSetLine }
