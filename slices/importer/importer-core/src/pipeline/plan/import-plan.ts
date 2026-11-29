/**
 * An import plan: one choice per record of an import, over every file that
 * brought it, suggested from what the server holds and changed by the
 * reviewer.
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Equal, HashSet, type Option } from 'effect'

import type * as RecordKey from '../4-group/record-key.ts'
import type * as RecordReferences from '../4-group/record-references.ts'
import type * as MatchedExternalReference from '../5-match/matched-external-reference.ts'
import * as PlannedRecord from './planned-record.ts'
import type * as RecordChoice from './record-choice.ts'

/**
 * Every record of an import, in plan order, each beside what the server
 * holds of it, the references between them (`groupPlacedResources`), and each
 * external reference beside the server records found for its target.
 *
 * @remarks
 * Plan order is the order the records' first copies came in. The record
 * references depend on the records alone, never on a choice, so a plan
 * holds the ones its records were suggested with.
 */
interface Type {
  readonly records: readonly PlannedRecord.Type[]
  readonly recordReferences: RecordReferences.Type
  readonly matchedExternalReferences: readonly MatchedExternalReference.Type[]
}

/**
 * The plan of `records`, in plan order, beside the references between them
 * (`recordReferences`) and the import's `matchedExternalReferences`, one per
 * `recordReferences`' external reference.
 */
const make = (
  records: readonly PlannedRecord.Type[],
  recordReferences: RecordReferences.Type,
  matchedExternalReferences: readonly MatchedExternalReference.Type[]
): Type => ({
  records,
  recordReferences,
  matchedExternalReferences,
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

export { choose, get, make, reset, setEdit }
export type { Type }
