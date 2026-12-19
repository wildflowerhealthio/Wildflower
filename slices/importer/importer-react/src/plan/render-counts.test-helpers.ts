/**
 * How many times a memoised component has rendered, for tests that pin a
 * `React.memo` holding: `react` with a `memo` that counts each render of
 * the component it wraps.
 *
 * @example
 * ```ts
 * vi.mock('react', async (importOriginal) => {
 *   const { withCountedMemo } = await import('./render-counts.test-helpers.ts')
 *   return withCountedMemo(await importOriginal<typeof React>())
 * })
 * ...
 * const before = rendersOf(ManualInspectionRecordCard)
 * ```
 *
 * @packageDocumentation
 */
import type * as React from 'react'

/** Each counted memoised component's render count, by the component `memo` gave. */
const countsByMemoised = new Map<unknown, { count: number }>()

/** Whether `component` is a class component, which is constructed, not called. */
const isClassComponent = (component: unknown): boolean =>
  typeof component === 'function' &&
  (component as { prototype?: { isReactComponent?: unknown } }).prototype?.isReactComponent !==
    undefined

/**
 * `react` whose `memo` counts each render of a function component it wraps:
 * the render of the component itself, not of the memo, so a render the memo
 * skips is not counted. Anything else (a class, a `forwardRef`) is
 * memoised as React would, uncounted.
 *
 * @param react - The real `react`, from `vi.mock`'s `importOriginal`
 * @returns `react` with the counting `memo`
 */
const withCountedMemo = (react: typeof React): typeof React => {
  const countedMemo = (component: unknown, arePropsEqual?: unknown): unknown => {
    if (typeof component !== 'function' || isClassComponent(component)) {
      return Reflect.apply(react.memo, undefined, [component, arePropsEqual])
    }
    const renders = { count: 0 }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a function and not a class: React calls it with its props
    const render = component as (props: object) => React.ReactNode
    const Counted = (props: object): React.ReactNode => {
      renders.count += 1
      return render(props)
    }
    Object.defineProperty(Counted, 'name', { value: render.name })
    const memoised: unknown = Reflect.apply(react.memo, undefined, [Counted, arePropsEqual])
    countsByMemoised.set(memoised, renders)
    return memoised
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- it hands every call to React's own memo, so it takes and gives what that takes and gives
  return { ...react, memo: countedMemo as typeof React.memo }
}

/**
 * How many times the component `memoised` wraps has rendered so far.
 *
 * @param memoised - A component `memo` gave under {@link withCountedMemo}
 * @returns Its render count
 * @throws Error when `memoised` was not made by the counting `memo`, such
 *   as when the test file does not mock `react` with {@link withCountedMemo}
 */
const rendersOf = (memoised: unknown): number => {
  const renders = countsByMemoised.get(memoised)
  if (renders === undefined) {
    throw new Error('Not a memoised component counted by withCountedMemo: mock react with it')
  }
  return renders.count
}

/**
 * How many times every function component memoised under
 * {@link withCountedMemo} has rendered so far, together.
 */
const rendersOfEveryMemoised = (): number =>
  [...countsByMemoised.values()].reduce((total, renders) => total + renders.count, 0)

export { rendersOf, rendersOfEveryMemoised, withCountedMemo }
