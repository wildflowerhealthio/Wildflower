/**
 * A weak tuple map: values held under a tuple of objects, each part compared
 * by identity and held weakly, so a value lives as long as every object of
 * its key does.
 *
 * @remarks
 * Written only through {@link getOrInsertComputed}, named for the `Map`
 * method that does the same for one key. A value stays right only while the
 * objects of its key are never changed, so a key holds immutable objects.
 *
 * A key's shape may end in a rest of objects
 * (`readonly [Document, ...Section[]]`), so the keys of one map may differ in
 * length, and one key may be the start of another. Each is a key of its own.
 *
 * @packageDocumentation
 */
import { Array as Arr } from 'effect'

/** A key: one object or more, each compared by identity. */
type Key = readonly [object, ...object[]]

/** A value held, boxed so that a held `undefined` is told apart from none. */
interface Held<Value> {
  readonly value: Value
}

/**
 * One step down the keys: the value held under each key that ends at this
 * step, and the next step under each key that goes on.
 */
interface Level<Value> {
  readonly values: WeakMap<object, Held<Value>>
  readonly levels: WeakMap<object, Level<Value>>
}

/**
 * A map from keys of shape `TKey` to values of `Value`.
 *
 * @typeParam TKey - The tuple of objects a value is held under. Every key
 *   of one map has this shape. It may end in a rest of objects.
 * @typeParam Value - The values held
 */
interface Type<in out TKey extends Key, Value> {
  readonly first: Level<Value>
  /**
   * Never set: the shape of the map's keys, for the type checker alone.
   * With `in out`, a map takes the keys of its own shape and no other.
   */
  readonly keyShape?: TKey
}

/** A step holding nothing. */
const emptyLevel = <Value>(): Level<Value> => ({ values: new WeakMap(), levels: new WeakMap() })

/** A map holding nothing. */
const make = <TKey extends Key, Value>(): Type<TKey, Value> => ({ first: emptyLevel() })

/** The step under `part` in `level`, made empty there when there is none. */
const levelUnder = <Value>(level: Level<Value>, part: object): Level<Value> => {
  const held = level.levels.get(part)
  if (held !== undefined) return held
  const made = emptyLevel<Value>()
  level.levels.set(part, made)
  return made
}

/**
 * The value `map` holds under `key`, first computed by `compute` and
 * inserted there when it holds none.
 *
 * @param map - The map
 * @param key - The objects the value is held under, each compared by
 *   identity
 * @param compute - Computes the value from `key`; called only when `map`
 *   holds none under it
 */
const getOrInsertComputed = <TKey extends Key, Value>(
  map: Type<TKey, Value>,
  key: TKey,
  compute: (key: TKey) => Value
): Value => {
  const lastLevel = Arr.reduce(Arr.initNonEmpty(key), map.first, levelUnder)
  const lastPart = Arr.lastNonEmpty(key)
  const held = lastLevel.values.get(lastPart)
  if (held !== undefined) return held.value
  const computed = compute(key)
  lastLevel.values.set(lastPart, { value: computed })
  return computed
}

export { getOrInsertComputed, make }
export type { Key, Type }
