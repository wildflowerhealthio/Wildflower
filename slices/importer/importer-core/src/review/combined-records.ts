/**
 * Combined records: the other constituents of each terminal record of a
 * plan, read once for a page that lists them.
 *
 * @packageDocumentation
 */
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, HashMap, Option } from 'effect'

import {
  ImportPlan,
  type PlanEntry,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
} from '../domain/index.ts'

/**
 * Under the key of each terminal record with other constituents
 * (`ImportPlan.terminalEntryOf`), the entries of those constituents,
 * combined into it straight or through another, in plan order. A record with
 * no other constituent is absent.
 *
 * @remarks
 * Read from the plan's choices and held by the review, never by the plan:
 * nothing written is read from it.
 */
type Type = HashMap.HashMap<RecordKey.Type, readonly PlanEntry.Type[]>

/** The combinations the choices of `plan` make, grouped by terminal entry. */
const groupedByTerminalEntry = (plan: ImportPlan.Type): Type =>
  HashMap.fromIterable(
    groupInOrder(
      Arr.filterMap(
        plan.entries.filter(RecordReviewed.isCombinedIntoIncoming),
        (otherConstituent) =>
          Option.map(ImportPlan.terminalEntryOf(plan, otherConstituent), (terminal) => ({
            terminalKey: RecordKeyed.keyOf(terminal),
            otherConstituent,
          }))
      ),
      ({ terminalKey }) => terminalKey
    ).map(
      ({ key, items }) =>
        [key, Data.array(items.map(({ otherConstituent }) => otherConstituent))] as const
    )
  )

/** The other constituents of a record that has none: one list, so every such record's are the same value. */
const NO_ENTRIES: readonly PlanEntry.Type[] = Data.array([])

/** The entries of the other constituents `combinedRecords` holds for the record under `key`; none when it has none. */
const otherConstituentsOf = (
  combinedRecords: Type,
  key: RecordKey.Type
): readonly PlanEntry.Type[] =>
  HashMap.get(combinedRecords, key).pipe(Option.getOrElse(() => NO_ENTRIES))

export { groupedByTerminalEntry, otherConstituentsOf }
export type { Type }
