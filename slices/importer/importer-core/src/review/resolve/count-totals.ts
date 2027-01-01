/**
 * Count totals: what counts where in a resolved import plan's totals, overall
 * and per file set.
 *
 * @packageDocumentation
 */
import type { FileSetId } from '@wildflowerhealthio/importer-fundamentals'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Option, Record } from 'effect'

import { FileSetMember, OnePerRecord, RecordReviewed } from '../../domain/index.ts'
import type { FormatKind } from '../../formats/index.ts'
import * as PlanResolution from './plan-resolution.ts'
import * as PlanTotals from './plan-totals.ts'

/** How many of `records` carry each label, a label none carries counting zero. */
const countLabelled = (
  records: readonly PlanResolution.ResolvedRecord[]
): ((label: PlanResolution.Label) => number) => {
  const byLabel = Arr.groupBy(records, PlanResolution.labelOf)
  return (label) =>
    Record.get(byLabel, label).pipe(
      Option.match({ onNone: () => 0, onSome: (labelled) => labelled.length })
    )
}

/**
 * The counts of `records` by their resolution's label, and of those among
 * them that are the reviewer's to decide (`RecordReviewed.isLeftToReviewer`).
 */
const countsOf = (records: readonly PlanResolution.ResolvedRecord[]): PlanTotals.Counts =>
  PlanTotals.makeCounts(
    countLabelled(records),
    countLabelled(Arr.filter(records, RecordReviewed.isLeftToReviewer))
  )

/** A resolved record beside one file set it is in. */
interface RecordInFileSet {
  readonly fileSetId: FileSetId.Type<FormatKind>
  readonly resolved: PlanResolution.ResolvedRecord
}

/** `resolved` beside each file set that its record is a member of (`FileSetMember.memberOf`). */
const inEachFileSet = (resolved: PlanResolution.ResolvedRecord): readonly RecordInFileSet[] =>
  FileSetMember.memberOf(resolved).map((fileSetId) => ({ fileSetId, resolved }))

/**
 * `resolution`'s counts: overall, and for each file set the records it
 * holds or names, so a record in two sets counts in each set's line,
 * the sets in the order a record is first in them.
 */
const countTotals = (resolution: PlanResolution.Type): PlanTotals.Type => {
  const resolvedInPlanOrder = OnePerRecord.inOrder(resolution)
  return PlanTotals.make(
    countsOf(resolvedInPlanOrder),
    groupInOrder(resolvedInPlanOrder.flatMap(inEachFileSet), ({ fileSetId }) => fileSetId).map(
      ({ items: inFileSet }) =>
        PlanTotals.makeFileSetCounts(
          Arr.headNonEmpty(inFileSet).fileSetId,
          countsOf(inFileSet.map(({ resolved }) => resolved))
        )
    )
  )
}

export { countTotals }
