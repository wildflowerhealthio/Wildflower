/**
 * A text-keyed map: values held under keys of any type, each key told from
 * another by its text. The map is made with the function that gives a key
 * its text, and holds each value under that text. So its callers hand it
 * keys, and never the text.
 *
 * @remarks
 * Two keys with the same text are one key: two `URL`s of one `href`, two
 * copies of one stored resource. An Effect `HashMap` keyed by the keys
 * themselves would hold each object apart, unless they implement `Equal`.
 *
 * The functions are named for the `HashMap` functions that do the same.
 * A map whose values are lists has three more: {@link fromGroupedEntries},
 * {@link appendAt} and {@link listAt}.
 *
 * A map holds its `textOf`, so two maps are deeply equal only when theirs
 * is the same function: give a function declared once, not one written
 * where the map is made.
 *
 * @packageDocumentation
 */
import { Array as Arr, flow, HashMap, Option } from 'effect'

import { groupInOrder } from './group-in-order.ts'

/**
 * A map from keys of `K` to values of `V`.
 *
 * @typeParam K - The keys. Two with the same text are the same key.
 * @typeParam V - The values held
 */
interface Type<K, V> {
  /** The text a key's value is held under. */
  readonly textOf: (key: K) => string
  readonly valuesByText: HashMap.HashMap<string, V>
}

/** A map holding nothing, whose keys are told apart by `textOf`. */
const empty = <K, V>(textOf: (key: K) => string): Type<K, V> => ({
  textOf,
  valuesByText: HashMap.empty(),
})

/**
 * The map of `entries`, each a key beside its value, whose keys are told
 * apart by `textOf`. Of two entries under one key, the later one's value is
 * held.
 */
const fromIterable = <K, V>({
  textOf,
  entries,
}: {
  readonly textOf: (key: K) => string
  readonly entries: Iterable<readonly [K, V]>
}): Type<K, V> => ({
  textOf,
  valuesByText: HashMap.fromIterable(
    Arr.map(Arr.fromIterable(entries), ([key, value]) => [textOf(key), value] as const)
  ),
})

/** The value `map` holds under `key`; `None` when it holds none. */
const get = <K, V>({ textOf, valuesByText }: Type<K, V>, key: K): Option.Option<V> =>
  HashMap.get(valuesByText, textOf(key))

/**
 * `map` with the value under `key` set to what `modify` gives of the value
 * held there, `None` when none is. When `modify` gives `None`, nothing is
 * held under `key`.
 */
const modifyAt = <K, V>(
  { textOf, valuesByText }: Type<K, V>,
  key: K,
  modify: (held: Option.Option<V>) => Option.Option<V>
): Type<K, V> => ({
  textOf,
  valuesByText: HashMap.modifyAt(valuesByText, textOf(key), modify),
})

/** Every value `map` holds. */
const toValues = <K, V>({ valuesByText }: Type<K, V>): readonly V[] =>
  HashMap.toValues(valuesByText)

/**
 * The map of what `f` gives of each value `map` holds, under the key that
 * value is held under. A key whose value `f` gives `None` of is absent.
 */
const filterMap = <K, A, B>(
  { textOf, valuesByText }: Type<K, A>,
  f: (value: A) => Option.Option<B>
): Type<K, B> => ({
  textOf,
  valuesByText: HashMap.filterMap(valuesByText, (value) => f(value)),
})

/**
 * The map of `entries` grouped: under each key, every value it comes
 * beside, in the order given. Its keys are told apart by `textOf`.
 */
const fromGroupedEntries = <K, V>({
  textOf,
  entries,
}: {
  readonly textOf: (key: K) => string
  readonly entries: Iterable<readonly [K, V]>
}): Type<K, Arr.NonEmptyReadonlyArray<V>> => ({
  textOf,
  valuesByText: HashMap.fromIterable(
    groupInOrder(entries, ([key]) => textOf(key)).map(
      ({ key: text, items: entriesUnderText }) =>
        [text, Arr.map(entriesUnderText, ([, value]) => value)] as const
    )
  ),
})

/**
 * `map` with `value` appended to the list under `key`. When it holds no
 * list there, the list is `value` alone.
 */
const appendAt = <K, V>(
  map: Type<K, Arr.NonEmptyReadonlyArray<V>>,
  key: K,
  value: V
): Type<K, Arr.NonEmptyReadonlyArray<V>> =>
  modifyAt(
    map,
    key,
    flow(
      Option.map(Arr.append(value)),
      Option.orElseSome(() => Arr.of(value))
    )
  )

/** The list `map` holds under `key`; an empty list when it holds none. */
const listAt = <K, V>(map: Type<K, Arr.NonEmptyReadonlyArray<V>>, key: K): readonly V[] =>
  Option.getOrElse(get(map, key), () => [])

export {
  appendAt,
  empty,
  filterMap,
  fromGroupedEntries,
  fromIterable,
  get,
  listAt,
  modifyAt,
  toValues,
}
export type { Type }
