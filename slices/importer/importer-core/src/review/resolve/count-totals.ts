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

/**
 * Whether `resolved` needs a decision: the reviewer is asked about it
 * (`RecordReviewed.isAskedOfReviewer`), decided or not, or it is `Open`, as
 * one merged into an incoming record no longer saved as new is.
 */
const needsDecision = (resolved: PlanResolution.ResolvedRecord): boolean =>
  RecordReviewed.isAskedOfReviewer(resolved) || PlanResolution.labelOf(resolved) === 'Open'

/**
 * The counts of `records`: grouped by their resolution's label, a label no
 * record has counting zero, and those that need a decision
 * ({@link needsDecision}).
 */
const countsOf = (records: readonly PlanResolution.ResolvedRecord[]): PlanTotals.Counts => {
  const byLabel = Arr.groupBy(records, PlanResolution.labelOf)
  return PlanTotals.makeCounts(
    (label) =>
      Record.get(byLabel, label).pipe(
        Option.match({ onNone: () => 0, onSome: (labelled) => labelled.length })
      ),
    Arr.filter(records, needsDecision).length
  )
}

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
