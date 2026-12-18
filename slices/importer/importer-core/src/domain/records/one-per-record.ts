/**
 * One per record: values of an import's records, one for each record, in
 * the order given, each found by its record's key.
 *
 * @packageDocumentation
 */
import { Option } from 'effect'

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

/** The value `onePerRecord` holds of the record under `key`; `None` when it holds none. */
const get = <Value extends RecordKeyed.Type>(
  { valuesByKeyText }: Type<Value>,
  key: RecordKey.Type
): Option.Option<Value> => Option.fromNullable(valuesByKeyText.get(RecordKey.textOf(key)))

export { fromValues, get, inOrder }
export type { Type }
