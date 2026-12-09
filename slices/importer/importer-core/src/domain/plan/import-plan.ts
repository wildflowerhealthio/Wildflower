/**
 * An import plan: one entry per record of an import, over every file that
 * brought it, each holding a choice suggested from what the server holds and
 * changed by the reviewer.
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Equal, HashSet, type Option } from 'effect'

import type * as DifferencesMemo from '../differences/differences-memo.ts'
import type * as MatchedExternalReference from '../matches/matched-external-reference.ts'
import type * as RecordKey from '../records/record-key.ts'
import type * as RecordReferences from '../records/record-references.ts'
import * as PlanEntry from './plan-entry.ts'
import type * as RecordChoice from './record-choice.ts'

/**
 * One entry per record of an import, in plan order, each holding what the
 * server holds of its record. Beside them: the references between the records
 * (`groupPlacedResources`), the differences memo their references are
 * compared by (`DifferencesMemo`), and each external reference beside the
 * server records found for its target.
 *
 * @remarks
 * Plan order is the order the records' first copies came in. The record
 * references depend on the records alone. The differences memo depends on
 * what Match gave. Neither depends on a choice.
 *
 * The one rule a caller of {@link make} keeps: `differencesMemo` is the memo
 * made from the matched records its entries were suggested from
 * (`DifferencesMemo.of`). Every difference in the plan is measured by it.
 * Outside tests, `suggestPlan` is where a plan is made, and it keeps that
 * rule. Every copy of a plan (`choose`, `reset`, `setEdit`, `withEntries`)
 * shares the memo, and a read again makes a new one. It is the one mutable
 * value a plan holds (`DifferencesMemo.Type`).
 */
interface Type {
  readonly entries: readonly PlanEntry.Type[]
  readonly recordReferences: RecordReferences.Type
  readonly differencesMemo: DifferencesMemo.Type
  readonly matchedExternalReferences: readonly MatchedExternalReference.Type[]
}

/**
 * The plan of `entries`, in plan order, beside the references between their
 * records (`recordReferences`), the differences memo their differences are
 * measured by (`differencesMemo`) and the import's
 * `matchedExternalReferences`, one per `recordReferences`' external
 * reference.
 *
 * @remarks
 * The caller keeps one rule: `differencesMemo` is the memo made from the
 * matched records these entries were suggested from (`DifferencesMemo.of`).
 * A memo made from other records gives wrong differences. Outside tests,
 * `suggestPlan` is where a plan is made.
 */
const make = ({
  entries,
  recordReferences,
  differencesMemo,
  matchedExternalReferences,
}: Type): Type => ({
  entries,
  recordReferences,
  differencesMemo,
  matchedExternalReferences,
})

/**
 * `plan` with `entries` in place of its own, each the entry of `plan` for
 * the same record, in plan order, maybe with another choice. Its references,
 * differences memo and matched external references stay as they are.
 */
const withEntries = (plan: Type, entries: readonly PlanEntry.Type[]): Type => ({
  ...plan,
  entries,
})

/** The entry of `plan` for the record under `key`. */
const get = (plan: Type, key: RecordKey.Type): Option.Option<PlanEntry.Type> =>
  Arr.findFirst(plan.entries, (entry) => Equal.equals(entry.record.key, key))

/** Whether `plan` holds an entry for the record under `key`. */
const has = (plan: Type, key: RecordKey.Type): boolean =>
  Arr.some(plan.entries, (entry) => Equal.equals(entry.record.key, key))

/** `plan` with `f` applied to the entry of each record under one of `keys`. */
const modifyEntries = (
  plan: Type,
  keys: Iterable<RecordKey.Type>,
  f: (entry: PlanEntry.Type) => PlanEntry.Type
): Type => {
  const modified = HashSet.fromIterable(keys)
  return {
    ...plan,
    entries: plan.entries.map((entry) =>
      HashSet.has(modified, entry.record.key) ? f(entry) : entry
    ),
  }
}

/** `plan` with the reviewer's `choice` for every record under one of `keys`, each edit removed whose record's choice that changes (`PlanEntry.withChoice`). */
const choose = (plan: Type, keys: Iterable<RecordKey.Type>, choice: RecordChoice.Type): Type =>
  modifyEntries(plan, keys, (entry) => PlanEntry.withChoice(entry, choice))

/** `plan` with the reviewer's choice cleared for every record under one of `keys`, back to its suggestion, each edit removed whose record's choice that changes (`PlanEntry.withChoiceCleared`). */
const reset = (plan: Type, keys: Iterable<RecordKey.Type>): Type =>
  modifyEntries(plan, keys, PlanEntry.withChoiceCleared)

/** `plan` with the entry of the record under `key` edited to `edit`, or its edit cleared by `None`. */
const setEdit = (plan: Type, key: RecordKey.Type, edit: Option.Option<FhirResource>): Type =>
  modifyEntries(plan, [key], (entry) => PlanEntry.withEdit(entry, edit))

export { choose, get, has, make, reset, setEdit, withEntries }
export type { Type }
