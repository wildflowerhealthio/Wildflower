/**
 * Incoming merges: the merges of a plan's records into each other. Which
 * records each one could merge into, and which ones each choice sends where.
 *
 * @packageDocumentation
 */
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, HashMap, Option, pipe } from 'effect'

import {
  type ImportPlan,
  IncomingResource,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
} from '../domain/index.ts'

/**
 * Under the key of each incoming record a choice merges a record into, the
 * entries whose choice does, in plan order. A record no choice merges one
 * into is absent.
 *
 * @remarks
 * Those merges are in force while the record under the key is saved as new
 * (`ImportPlan.entryMergedIntoOf`). While it is not, each of those entries
 * is undecided.
 */
type Type = HashMap.HashMap<RecordKey.Type, readonly PlanEntry.Type[]>

/** The incoming merges the choices of `plan` make. */
const of = (plan: ImportPlan.Type): Type =>
  HashMap.fromIterable(
    groupInOrder(
      Arr.filterMap(plan.entries, (entry) =>
        pipe(
          RecordReviewed.effectiveChoiceOf(entry),
          Option.flatMap(RecordChoice.incomingKeyIfMerge),
          Option.map((into) => ({ into, entry }))
        )
      ),
      ({ into }) => into
    ).map(({ key, items }) => [key, Data.array(items.map(({ entry }) => entry))] as const)
  )

/** The entries merging into a record none merges into: one list, so every such record's are the same value. */
const NO_ENTRIES: readonly PlanEntry.Type[] = Data.array([])

/** The entries `incomingMerges` sends into the record under `into`; none when it sends none there. */
const entriesMergingInto = (
  incomingMerges: Type,
  into: RecordKey.Type
): readonly PlanEntry.Type[] =>
  HashMap.get(incomingMerges, into).pipe(Option.getOrElse(() => NO_ENTRIES))

/**
 * The entries of `plan` whose record `entry`'s could merge into, in plan
 * order: every other one of its type that is saved as new. So a record
 * merged elsewhere is not among them, and the one it went into is.
 *
 * @remarks
 * None for a record with an identity match on the server that may be its
 * own (`PlanEntry.hasIdentityMatchThatMayBeItsOwn`): that is where it goes.
 * One whose number is evidently a stranger's there can still merge.
 */
const entriesToMergeInto = (
  plan: ImportPlan.Type,
  entry: PlanEntry.Type
): readonly PlanEntry.Type[] =>
  PlanEntry.hasIdentityMatchThatMayBeItsOwn(entry)
    ? []
    : plan.entries.filter(
        (other) =>
          RecordReviewed.isSavedAsNew(other) &&
          IncomingResource.resourceTypeOf(other) === IncomingResource.resourceTypeOf(entry) &&
          !RecordKeyed.sameKey(other, RecordKeyed.keyOf(entry))
      )

export { entriesMergingInto, entriesToMergeInto, of }
export type { Type }
