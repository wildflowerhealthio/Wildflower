import { MutableHashSet } from 'effect'

/**
 * `items` with each kept once by `keyOf`, the first of each key kept, in the
 * order they first appear.
 *
 * @remarks
 * Keys are compared by `Equal`, as `groupInOrder` compares them, so a key may
 * be any value: a `Data` struct or tagged value as well as a string.
 * `Array.dedupeWith` compares every pair of items; this walks them once.
 */
const dedupeInOrderBy = <A>(items: Iterable<A>, keyOf: (item: A) => unknown): readonly A[] => {
  const seenKeys = MutableHashSet.empty<unknown>()
  const kept: A[] = []
  for (const item of items) {
    const key = keyOf(item)
    if (!MutableHashSet.has(seenKeys, key)) {
      MutableHashSet.add(seenKeys, key)
      kept.push(item)
    }
  }
  return kept
}

export { dedupeInOrderBy }
