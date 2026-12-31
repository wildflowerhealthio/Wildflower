/**
 * The terminal entry of a plan's entry: where a chain of combinations into
 * incoming records ends, and whether anything is decided there.
 *
 * @packageDocumentation
 */
import { Array as Arr, HashSet, Option } from 'effect'

import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'
import type * as ImportPlan from './import-plan.ts'
import type * as PlanEntry from './plan-entry.ts'
import * as RecordReviewed from './record-reviewed.ts'

/** The entry of `plan` for the record under `key`. */
const entryUnder = (plan: ImportPlan.Type, key: RecordKey.Type): Option.Option<PlanEntry.Type> =>
  Arr.findFirst(plan.entries, (entry) => RecordKeyed.sameKey(entry, key))

/**
 * The terminal entry of `entry`'s record: its own, unless its effective
 * choice combines it into another incoming record
 * (`RecordChoice.CombineIntoIncomingRecord`), when it is the terminal entry of
 * that record. So a chain of combinations is followed to its end, and the entry
 * given back holds a terminal choice or none.
 *
 * @returns `None` when the chain names a record `plan` holds no entry for,
 *   or comes back on itself. Nothing is decided for such a record.
 *
 * @remarks
 * The one place that says every constituent of a record goes where its
 * terminal constituent goes: their content, id and choice are those of the
 * terminal one. It is read from the choices each time and stored nowhere, so
 * no choice leaves a stale answer.
 */
const terminalEntryOf = (
  plan: ImportPlan.Type,
  entry: PlanEntry.Type
): Option.Option<PlanEntry.Type> => {
  /** The entry at the end of the chain from `current`, having passed the entries of `passedKeys`. */
  const endOfChainFrom = (
    current: PlanEntry.Type,
    passedKeys: HashSet.HashSet<RecordKey.Type>
  ): Option.Option<PlanEntry.Type> =>
    Option.match(RecordReviewed.nextConstituentOf(current), {
      onNone: () => Option.some(current),
      onSome: (nextConstituent) =>
        HashSet.has(passedKeys, nextConstituent)
          ? Option.none()
          : Option.flatMap(entryUnder(plan, nextConstituent), (next) =>
              endOfChainFrom(next, HashSet.add(passedKeys, nextConstituent))
            ),
    })
  return RecordReviewed.isCombinedIntoIncoming(entry)
    ? endOfChainFrom(entry, HashSet.make(RecordKeyed.keyOf(entry)))
    : Option.some(entry)
}

/**
 * Whether nothing is decided for `entry`'s record, which blocks the write:
 * its terminal entry ({@link terminalEntryOf}) has no effective choice
 * (`RecordReviewed.isUndecided`), or there is none.
 */
const isUndecided = (plan: ImportPlan.Type, entry: PlanEntry.Type): boolean =>
  terminalEntryOf(plan, entry).pipe(
    Option.map(RecordReviewed.isUndecided),
    Option.getOrElse(() => true)
  )

export { entryUnder, isUndecided, terminalEntryOf }
