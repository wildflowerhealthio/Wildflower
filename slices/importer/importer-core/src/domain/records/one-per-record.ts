/**
 * One per record: a value for each of some records of an import, in the
 * records' order, each found by its record's key.
 *
 * @packageDocumentation
 */
import { Array as Arr, HashMap, Option } from 'effect'

import type * as RecordKey from './record-key.ts'
import * as RecordKeyed from './record-keyed.ts'

/**
 * A value for each of some records, in the records' order. It holds one
 * value per record, and a record's value is found by the record's key
 * without reading the others ({@link get}).
 *
 * @remarks
 * Which records it is of, and in which order, is said once, where it is
 * made of record-keyed values ({@link fromValues}). {@link map} makes
 * another of the same records in the same order, sharing
 * `positionsByKey`, so neither can change on the way from a plan's entries
 * to its resolution.
 *
 * @typeParam Value - What it holds of each record
 */
interface Type<Value> {
  /** The value of each record, in the records' order. */
  readonly values: readonly Value[]
  /** Where each record's value is among `values`, by the record's key. */
  readonly positionsByKey: HashMap.HashMap<RecordKey.Type, number>
}

/**
 * `values`, each the value of its own record (`RecordKeyed.keyOf`), in the
 * order given.
 *
 * @throws When two of `values` are of one record, a defect: every list of
 *   an import's records comes from Group, which makes one record per key,
 *   by steps that keep one value per record.
 */
const fromValues = <Value extends RecordKeyed.Type>(values: readonly Value[]): Type<Value> => {
  const keys = values.map(RecordKeyed.keyOf)
  const positionsByKey = HashMap.fromIterable(keys.map((key, position) => [key, position] as const))
  if (HashMap.size(positionsByKey) === values.length) return { values, positionsByKey }
  const keyOfTwoValues = keys.find(
    (key, position) => !Option.contains(HashMap.get(positionsByKey, key), position)
  )
  throw new Error(`Two values are of the one record under ${JSON.stringify(keyOfTwoValues)}`)
}

/**
 * What `mappedOf` makes of each value `onePerRecord` holds, each the value
 * of the same record, in the same order.
 */
const map = <Value, Mapped>(
  { values, positionsByKey }: Type<Value>,
  mappedOf: (value: Value) => Mapped
): Type<Mapped> => ({
  values: values.map((value) => mappedOf(value)),
  positionsByKey,
})

/** Every value `onePerRecord` holds, in its records' order. */
const inOrder = <Value>({ values }: Type<Value>): readonly Value[] => values

/** The value `onePerRecord` holds of the record under `key`; `None` when it is of no such record. */
const get = <Value>(
  { values, positionsByKey }: Type<Value>,
  key: RecordKey.Type
): Option.Option<Value> =>
  Option.flatMap(HashMap.get(positionsByKey, key), (position) => Arr.get(values, position))

export { fromValues, get, inOrder, map }
export type { Type }
