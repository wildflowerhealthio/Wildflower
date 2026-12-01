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
 * The weak maps a key of shape `TKey` walks. There is one level per part of
 * the key. Each level but the last holds the next level under a part. The
 * last level holds the values.
 */
type Levels<TKey extends Key, Value> = TKey extends readonly [
  infer First extends object,
  ...infer Rest,
]
  ? Rest extends Key
    ? WeakMap<First, Levels<Rest, Value>>
    : WeakMap<First, Held<Value>>
  : never

/**
 * A map from keys of shape `TKey` to values of `Value`.
 *
 * @typeParam TKey - The tuple of objects a value is held under. Every key
 *   of one map has this shape.
 * @typeParam Value - The values held
 */
interface Type<TKey extends Key, Value> {
  readonly levels: Levels<TKey, Value>
}

/** A level as the walk down a key reads it, whichever part of the key it is for. */
type AnyLevel = WeakMap<object, unknown>

/** A map holding nothing. */
const make = <TKey extends Key, Value>(): Type<TKey, Value> => ({
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an empty weak map is a first level for a key of any shape
  levels: new WeakMap() as Levels<TKey, Value>,
})

/** Whether `value` is a level: a weak map. */
const isLevel = (value: unknown): value is AnyLevel => value instanceof WeakMap

/** The level under `part` in `level`, made empty there when there is none. */
const levelUnder = (level: AnyLevel, part: object): AnyLevel => {
  const held = level.get(part)
  if (isLevel(held)) return held
  const made: AnyLevel = new WeakMap()
  level.set(part, made)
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
  const lastLevel = Arr.reduce(Arr.initNonEmpty(key), map.levels, levelUnder)
  const lastPart = Arr.lastNonEmpty(key)
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the key's shape puts the held values under its last part
  const held = lastLevel.get(lastPart) as Held<Value> | undefined
  if (held !== undefined) return held.value
  const computed = compute(key)
  lastLevel.set(lastPart, { value: computed } satisfies Held<Value>)
  return computed
}

export { getOrInsertComputed, make }
export type { Key, Type }
