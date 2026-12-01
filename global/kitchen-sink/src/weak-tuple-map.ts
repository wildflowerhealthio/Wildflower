/**
 * A weak tuple map: values kept under a tuple of objects, each part compared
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
 * Every key that starts with the same parts: by its last part, the value of
 * each key that ends one part further on, and by its next part, the keys
 * that go on longer.
 */
interface Branch<Value> {
  readonly heldByLastPart: WeakMap<object, Held<Value>>
  readonly branchesByNextPart: WeakMap<object, Branch<Value>>
}

/**
 * A map from tuples of objects shaped `TKey` to values of `Value`.
 *
 * @typeParam TKey - The tuple of objects a value is kept under
 * @typeParam Value - The values kept
 */
interface Type<TKey extends Key, Value> {
  readonly root: Branch<Value>
  /** Never set: ties the map to the keys it takes. */
  readonly keyShape?: (key: TKey) => void
}

const emptyBranch = <Value>(): Branch<Value> => ({
  heldByLastPart: new WeakMap(),
  branchesByNextPart: new WeakMap(),
})

/** A map holding nothing. */
const make = <TKey extends Key, Value>(): Type<TKey, Value> => ({ root: emptyBranch() })

/** The branch under `part` from `branch`, made empty there when there is none. */
const branchUnder = <Value>(branch: Branch<Value>, part: object): Branch<Value> => {
  const held = branch.branchesByNextPart.get(part)
  if (held !== undefined) return held
  const made = emptyBranch<Value>()
  branch.branchesByNextPart.set(part, made)
  return made
}

/**
 * The value `map` holds under `key`, first computed by `compute` and
 * inserted there when it holds none.
 *
 * @param map - The map
 * @param key - The objects the value is kept under, each compared by
 *   identity
 * @param compute - Computes the value from `key`; called only when `map`
 *   holds none under it
 */
const getOrInsertComputed = <TKey extends Key, Value>(
  map: Type<TKey, Value>,
  key: TKey,
  compute: (key: TKey) => Value
): Value => {
  const branch = Arr.reduce(Arr.initNonEmpty(key), map.root, branchUnder)
  const lastPart = Arr.lastNonEmpty(key)
  const held = branch.heldByLastPart.get(lastPart)
  if (held !== undefined) return held.value
  const computed = compute(key)
  branch.heldByLastPart.set(lastPart, { value: computed })
  return computed
}

export { getOrInsertComputed, make }
export type { Key, Type }
