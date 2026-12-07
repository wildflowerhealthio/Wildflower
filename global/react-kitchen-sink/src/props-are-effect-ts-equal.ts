import { Equal, Predicate } from 'effect'

/** Whether two values of one prop are equal: numbers by `Object.is`, anything else by `Equal.equals`. */
const valuesAreEqual = (before: unknown, after: unknown): boolean =>
  Predicate.isNumber(before) ? Object.is(before, after) : Equal.equals(before, after)

/**
 * Whether two props of a component hold the same keys, each value equal to
 * the other's by Effect TS's `Equal.equals`: the comparison `React.memo` takes as its
 * second argument, so a memoised component renders again only when a prop
 * changes in value.
 *
 * @remarks
 * `Equal.equals` compares an Effect `Data` value, an `Option` and any
 * other value implementing `Equal` by its parts, and a plain object, an
 * array or a function by reference. So a prop built again on each render
 * as an equal `Data` value leaves the component alone, where `React.memo`'s
 * own comparison would render it again. A number is compared as
 * `React.memo` compares it (`Object.is`): `NaN` is equal to `NaN`, and `0`
 * is not `-0`, where `Equal.equals` holds the opposite of each.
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
        Object.hasOwn(after, key) &&
        valuesAreEqual(Reflect.get(before, key), Reflect.get(after, key))
    )
  )
}

export { propsAreEffectTsEqual }
