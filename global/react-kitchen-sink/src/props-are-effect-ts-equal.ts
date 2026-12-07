import { Equal } from 'effect'

/**
 * Whether two props of a component hold the same keys, each value equal to
 * the other's by Effect TS's `Equal.equals`: the comparison `React.memo` takes as its
 * second argument, so a memoised component renders again only when a prop
 * changes in value.
 *
 * @remarks
 * `Equal.equals` compares an Effect `Data` value, an `Option` and any
 * other value implementing `Equal` by its parts, and everything else as
 * `Object.is` does: a string or a number by value, a plain object, an
 * array or a function by reference. So a prop built again on each render
 * as an equal `Data` value leaves the component alone, where `React.memo`'s
 * own comparison would render it again.
 *
 * @example
 * ```tsx
 * const Row = memo(UnmemoisedRow, propsAreEffectTsEqual)
 * ```
 */
const propsAreEffectTsEqual = <P extends object>(
  before: Readonly<P>,
  after: Readonly<P>
): boolean => {
  const keys = Object.keys(before)
  return (
    keys.length === Object.keys(after).length &&
    keys.every(
      (key) =>
        Object.hasOwn(after, key) && Equal.equals(Reflect.get(before, key), Reflect.get(after, key))
    )
  )
}

export { propsAreEffectTsEqual }
