/**
 * One per record: values of an import's records, one for each record, in
 * the order given, each found by its record's key.
 *
 * @packageDocumentation
 */
import { Array as Arr, Option } from 'effect'

import * as RecordKey from './record-key.ts'
import * as RecordKeyed from './record-keyed.ts'

/**
 * One value for each of some records, in the order they were given
 * ({@link fromValues}). It holds no two values of one record, and a value
 * is found by its record's key without reading the others ({@link get}).
 *
 * @remarks
 * Each value is held under its own record's key (`RecordKeyed.keyOf`), as
 * text (`RecordKey.textOf`). So a caller hands it values and keys, never a
 * key beside a value and never the text. A native `Map` holds them, which
 * gives them back in the order they went in; an Effect `HashMap` gives
 * them back in the order of their hashes.
 *
 * @typeParam Value - The values held, each of one record
 */
interface Type<Value extends RecordKeyed.Type> {
  /** Each value under its record's key as text, in the order given. */
  readonly valuesByKeyText: ReadonlyMap<string, Value>
}

/** The text `value` is held under: its record's key as text. */
const keyTextOf = (value: RecordKeyed.Type): string => RecordKey.textOf(RecordKeyed.keyOf(value))

/**
 * `values`, one per record, in the order given.
 *
 * @throws When two of `values` are of one record, a defect: every list of
 *   an import's records comes from Group, which makes one record per key,
 *   by steps that keep one value per record.
 */
const fromValues = <Value extends RecordKeyed.Type>(values: readonly Value[]): Type<Value> => {
  const valuesByKeyText = new Map(values.map((value) => [keyTextOf(value), value] as const))
  if (valuesByKeyText.size !== values.length) {
    const keyTexts = values.map(keyTextOf)
    const repeatedKeyText = keyTexts.find((keyText, index) => keyTexts.indexOf(keyText) !== index)
    throw new Error(`Two values are of the one record under ${repeatedKeyText}`)
  }
  return { valuesByKeyText }
}

/** Every value `onePerRecord` holds, in the order they were given. */
const inOrder = <Value extends RecordKeyed.Type>({
  valuesByKeyText,
}: Type<Value>): readonly Value[] => Array.from(valuesByKeyText.values())

/**
 * `values`, one per record, in the order given: what {@link fromValues}
 * gives of them, made from `previous` when `values` are `previous`'s with
 * some replaced, each by a value of the same record. Then only the
 * replaced values are asked their key, and `previous` itself is given back
 * when none is replaced. For any other `values` it is made as
 * {@link fromValues} makes it.
 *
 * @param previous - What was made of the same records before, as after a
 *   reviewer's earlier choice
 * @param values - The values now, in order
 *
 * @throws When two of `values` are of one record ({@link fromValues}).
 */
const fromValuesReusing = <Value extends RecordKeyed.Type>(
  previous: Type<Value>,
  values: readonly Value[]
): Type<Value> => {
  const previousInOrder = inOrder(previous)
  if (previousInOrder.length !== values.length) return fromValues(values)
  const replacements = Arr.zip(previousInOrder, values).filter(
    ([previousValue, value]) => previousValue !== value
  )
  if (replacements.length === 0) return previous
  const isEachOfTheSameRecord = replacements.every(([previousValue, value]) =>
    RecordKeyed.sameKey(previousValue, value)
  )
  return isEachOfTheSameRecord
    ? {
        valuesByKeyText: new Map([
          ...previous.valuesByKeyText,
          ...replacements.map(([, value]) => [keyTextOf(value), value] as const),
        ]),
      }
    : fromValues(values)
}

/** The value `onePerRecord` holds of the record under `key`; `None` when it holds none. */
const get = <Value extends RecordKeyed.Type>(
  { valuesByKeyText }: Type<Value>,
  key: RecordKey.Type
): Option.Option<Value> => Option.fromNullable(valuesByKeyText.get(RecordKey.textOf(key)))

export { fromValues, fromValuesReusing, get, inOrder }
export type { Type }
