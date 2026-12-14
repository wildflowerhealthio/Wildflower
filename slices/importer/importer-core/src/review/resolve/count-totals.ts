/**
 * Count totals: what counts where in a resolved import plan's totals, overall
 * and per file set.
 *
 * @packageDocumentation
 */
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Option, Record } from 'effect'

import { type FileSet, RecordReviewed } from '../../domain/index.ts'
import type { FormatKind } from '../../formats/index.ts'
import type * as PlanResolution from './plan-resolution.ts'
import * as PlanTotals from './plan-totals.ts'

/**
 * The counts of `records`: grouped by their resolution's label, a label no
 * record has counting zero, and those the reviewer is asked about
 * (`RecordReviewed.isAskedOfReviewer`).
 */
const countsOf = (records: readonly PlanResolution.ResolvedRecord[]): PlanTotals.Counts => {
  const byLabel = Arr.groupBy(records, ({ label }) => label)
  return PlanTotals.makeCounts(
    (label) =>
      Record.get(byLabel, label).pipe(
        Option.match({ onNone: () => 0, onSome: (labelled) => labelled.length })
      ),
    Arr.filter(records, RecordReviewed.isAskedOfReviewer).length
  )
}

/** A resolved record beside one file set that brought it. */
interface BroughtRecord {
  readonly fileSetId: FileSet.Id<FormatKind>
  readonly resolved: PlanResolution.ResolvedRecord
}

/** `resolved` beside each file set that brought its record (`IncomingRecord.Type`'s `broughtBy`). */
const broughtBy = (resolved: PlanResolution.ResolvedRecord): readonly BroughtRecord[] =>
  resolved.entry.record.broughtBy.map((fileSetId) => ({ fileSetId, resolved }))

/**
 * `resolution`'s counts: overall, and for each file set the records it
 * brought, so a record two sets bring counts in each set's line,
 * the sets in the order they first bring a record.
 */
const countTotals = (resolution: PlanResolution.Type): PlanTotals.Type =>
  PlanTotals.make(
    countsOf(resolution),
    groupInOrder(resolution.flatMap(broughtBy), ({ fileSetId }) => fileSetId).map(
      ({ items: brought }) =>
        PlanTotals.makeFileSetCounts(
          Arr.headNonEmpty(brought).fileSetId,
          countsOf(brought.map(({ resolved }) => resolved))
        )
    )
  )

export { countTotals }
