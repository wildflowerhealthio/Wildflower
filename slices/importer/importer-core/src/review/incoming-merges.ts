/**
 * Incoming merges: which records of a plan are merged into which, read
 * once for a page that lists them.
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
 * Under the key of each record that prevails for others
 * (`ImportPlan.prevailingEntryOf`), the entries of the records merged into
 * it, straight or through another, in plan order. A record nothing is merged
 * into is absent.
 *
 * @remarks
 * Read from the plan's choices and held by the review, never by the plan:
 * nothing written is read from it.
 */
type Type = HashMap.HashMap<RecordKey.Type, readonly PlanEntry.Type[]>

/** The incoming merges the choices of `plan` make. */
const of = (plan: ImportPlan.Type): Type =>
  HashMap.fromIterable(
    groupInOrder(
      Arr.filterMap(plan.entries.filter(RecordReviewed.isMergedIntoIncoming), (merged) =>
        Option.map(ImportPlan.prevailingEntryOf(plan, merged), (prevailing) => ({
          prevailingKey: RecordKeyed.keyOf(prevailing),
          merged,
        }))
      ),
      ({ prevailingKey }) => prevailingKey
    ).map(({ key, items }) => [key, Data.array(items.map(({ merged }) => merged))] as const)
  )

/** The entries merged into a record none is merged into: one list, so every such record's are the same value. */
const NO_ENTRIES: readonly PlanEntry.Type[] = Data.array([])

/** The entries of the records `incomingMerges` holds as merged into the one under `key`; none when none is. */
const entriesMergedInto = (incomingMerges: Type, key: RecordKey.Type): readonly PlanEntry.Type[] =>
  HashMap.get(incomingMerges, key).pipe(Option.getOrElse(() => NO_ENTRIES))

export { entriesMergedInto, of }
export type { Type }
