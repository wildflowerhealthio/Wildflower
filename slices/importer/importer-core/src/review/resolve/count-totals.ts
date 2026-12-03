/**
 * Count totals: what counts where in a resolved import plan's totals, overall
 * and per file set.
 *
 * @packageDocumentation
 */
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Option, Record } from 'effect'

import * as PlanEntry from '../../domain/plan/plan-entry.ts'
import * as FileSetOrigin from '../../domain/records/file-set-origin.ts'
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
    Arr.filter(records, ({ entry }) => PlanEntry.needsDecision(entry)).length
  )
}

/** A resolved record beside one file set that brought it. */
interface BroughtRecord {
  readonly origin: FileSetOrigin.Type
  readonly resolved: PlanResolution.ResolvedRecord
}

/** `resolved` beside each file set that brought its record (`IncomingRecord.Type`'s `broughtBy`). */
const broughtBy = (resolved: PlanResolution.ResolvedRecord): readonly BroughtRecord[] =>
  resolved.entry.record.broughtBy.map((origin) => ({ origin, resolved }))

/**
 * `resolution`'s counts: overall, and for each file set the records it
 * brought, so a record two sets bring counts in each set's line,
 * the sets in the order they first bring a record.
 */
const countTotals = (resolution: PlanResolution.Type): PlanTotals.Type =>
  PlanTotals.make(
    countsOf(resolution),
    groupInOrder(resolution.flatMap(broughtBy), ({ origin }) => FileSetOrigin.idOf(origin)).map(
      ({ items: brought }) =>
        PlanTotals.makeFileSetCounts(
          Arr.headNonEmpty(brought).origin,
          countsOf(brought.map(({ resolved }) => resolved))
        )
    )
  )

export { countTotals }
