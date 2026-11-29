/**
 * Count totals: what counts where in a resolved import plan's totals, overall
 * and per file set.
 *
 * @packageDocumentation
 */
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Option, Record } from 'effect'

import * as FileSetOrigin from '../3-place/file-set-origin.ts'
import * as PlannedRecord from '../plan/planned-record.ts'
import type * as PlanResolution from './plan-resolution.ts'
import * as PlanTotals from './plan-totals.ts'

/**
 * The counts of `records`: grouped by their resolution's label, a label no
 * record has counting zero, and those that need a decision.
 */
const countsOf = (records: readonly PlanResolution.ResolvedRecord[]): PlanTotals.Counts => {
  const byLabel = Arr.groupBy(records, ({ label }) => label)
  return PlanTotals.makeCounts(
    (label) =>
      Record.get(byLabel, label).pipe(
        Option.match({ onNone: () => 0, onSome: (labelled) => labelled.length })
      ),
    Arr.filter(records, ({ planned }) => PlannedRecord.needsDecision(planned)).length
  )
}

/** A resolved record beside one file set that brought a copy of it. */
interface BroughtRecord {
  readonly origin: FileSetOrigin.Type
  readonly resolved: PlanResolution.ResolvedRecord
}

/** `resolved` beside each file set its copies came from, each set once, in the order of its copies. */
const broughtBy = (resolved: PlanResolution.ResolvedRecord): readonly BroughtRecord[] =>
  groupInOrder(resolved.planned.record.copies, ({ origin }) => FileSetOrigin.idOf(origin)).map(
    ({ items: [{ origin }] }) => ({ origin, resolved })
  )

/**
 * `resolution`'s counts: overall, and for each file set the records it
 * brought a copy of, so a record two sets bring counts in each set's line,
 * the sets in the order they first bring a record.
 */
const countTotals = (resolution: PlanResolution.Type): PlanTotals.Type =>
  PlanTotals.make(
    countsOf(resolution.records),
    groupInOrder(resolution.records.flatMap(broughtBy), ({ origin }) =>
      FileSetOrigin.idOf(origin)
    ).map(({ items: brought }) =>
      PlanTotals.makeFileSetCounts(
        Arr.headNonEmpty(brought).origin,
        countsOf(brought.map(({ resolved }) => resolved))
      )
    )
  )

export { countTotals }
