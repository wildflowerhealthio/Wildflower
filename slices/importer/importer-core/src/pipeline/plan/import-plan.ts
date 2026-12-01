/**
 * An import plan: one choice per record of an import, over every file that
 * brought it, suggested from what the server holds and changed by the
 * reviewer.
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Equal, HashMap, HashSet, Option } from 'effect'

import * as IncomingRecord from '../4-group/incoming-record.ts'
import type * as RecordKey from '../4-group/record-key.ts'
import type * as RecordReferences from '../4-group/record-references.ts'
import type * as MatchedExternalReference from '../5-match/matched-external-reference.ts'
import type * as DifferencesMemo from '../merging/differences-of/differences-memo.ts'
import * as PlannedRecord from './planned-record.ts'
import type * as RecordChoice from './record-choice.ts'

/**
 * Every record of an import, in plan order, each beside what the server
 * holds of it, the references between them (`groupPlacedResources`), how
 * their references compare and the differences found so
 * (`DifferencesMemo`), each external reference beside the server records
 * found for its target, and the fresh ids drawn for the plan.
 *
 * @remarks
 * Plan order is the order the records' first copies came in. The record
 * references depend on the records alone and the differences memo on what
 * Match gave, never on a choice, so a plan holds the memo its records were
 * suggested with, which every difference in it is measured by. Every copy
 * of a plan (`choose`, `reset`, `setEdit`, `withRecords`) shares it, and a
 * read again makes a new one. It is the one mutable value a plan holds
 * (`DifferencesMemo.Type`).
 * `freshIds` holds, by its key, one id for each record a server record sits
 * under the id Place derived for it ({@link drawFreshIds}): the id it is
 * saved as new under, so resolving one plan always writes it under the same
 * id.
 */
interface Type {
  readonly records: readonly PlannedRecord.Type[]
  readonly recordReferences: RecordReferences.Type
  readonly differencesMemo: DifferencesMemo.Type
  readonly matchedExternalReferences: readonly MatchedExternalReference.Type[]
  readonly freshIds: HashMap.HashMap<RecordKey.Type, string>
}

/**
 * The plan of `records`, in plan order, beside the references between them
 * (`recordReferences`), how their references compare and the differences
 * found so (`differencesMemo`) and the import's `matchedExternalReferences`,
 * one per `recordReferences`' external reference; no fresh id drawn yet
 * ({@link drawFreshIds}).
 *
 * @param differencesMemo - The differences memo of `records`
 *   (`DifferencesMemo.of` them): the one their suggestions were measured
 *   with
 */
const make = ({
  records,
  recordReferences,
  differencesMemo,
  matchedExternalReferences,
}: Omit<Type, 'freshIds'>): Type => ({
  records,
  recordReferences,
  differencesMemo,
  matchedExternalReferences,
  freshIds: HashMap.empty(),
})

/**
 * `plan` with a fresh id for each of its records that a server record sits
 * under the id Place derived for it (`MatchedRecord.serverRecordUnderDerivedId`),
 * drawn from `mintId` once each, in plan order, in place of any it held.
 *
 * @param plan - The plan, as suggested
 * @param mintId - Draws one id each time it is called; `randomResourceId`
 *   outside tests
 */
const drawFreshIds = (plan: Type, mintId: () => string): Type => ({
  ...plan,
  freshIds: HashMap.fromIterable(
    Arr.filterMap(plan.records, ({ record, serverRecordUnderDerivedId }) =>
      Option.map(serverRecordUnderDerivedId, () => [record.key, mintId()] as const)
    )
  ),
})

/**
 * The fresh id `plan` holds for `planned`, one of its records that a server
 * record sits under the id Place derived for it.
 *
 * @throws When `plan` holds none for it: its fresh ids were never drawn
 *   ({@link drawFreshIds}), a defect of whoever built it.
 */
const freshIdOf = (plan: Type, planned: PlannedRecord.Type): string =>
  Option.getOrThrowWith(
    HashMap.get(plan.freshIds, planned.record.key),
    () => new Error(`The plan holds no fresh id for ${IncomingRecord.titleOf(planned.record)}`)
  )

/**
 * `plan` with `records` in place of its own, each the record of `plan` under
 * its key, in plan order, maybe with another choice: its references,
 * differences memo, matched external references and fresh ids kept.
 */
const withRecords = (plan: Type, records: readonly PlannedRecord.Type[]): Type => ({
  ...plan,
  records,
})

/** The record of `plan` under `key`. */
const get = (plan: Type, key: RecordKey.Type): Option.Option<PlannedRecord.Type> =>
  Arr.findFirst(plan.records, (planned) => Equal.equals(planned.record.key, key))

/** `plan` with `f` applied to each record under one of `keys`. */
const modifyRecords = (
  plan: Type,
  keys: Iterable<RecordKey.Type>,
  f: (planned: PlannedRecord.Type) => PlannedRecord.Type
): Type => {
  const modified = HashSet.fromIterable(keys)
  return {
    ...plan,
    records: plan.records.map((planned) =>
      HashSet.has(modified, planned.record.key) ? f(planned) : planned
    ),
  }
}

/** `plan` with the reviewer's `choice` for every record under one of `keys`. */
const choose = (plan: Type, keys: Iterable<RecordKey.Type>, choice: RecordChoice.Type): Type =>
  modifyRecords(plan, keys, (planned) => PlannedRecord.withChoice(planned, choice))

/** `plan` with the reviewer's choice cleared for every record under one of `keys`, back to its suggestion. */
const reset = (plan: Type, keys: Iterable<RecordKey.Type>): Type =>
  modifyRecords(plan, keys, PlannedRecord.withChoiceCleared)

/** `plan` with the record under `key` edited to `edit`, or its edit cleared by `None`. */
const setEdit = (plan: Type, key: RecordKey.Type, edit: Option.Option<FhirResource>): Type =>
  modifyRecords(plan, [key], (planned) => PlannedRecord.withEdit(planned, edit))

export { choose, drawFreshIds, freshIdOf, get, make, reset, setEdit, withRecords }
export type { Type }
