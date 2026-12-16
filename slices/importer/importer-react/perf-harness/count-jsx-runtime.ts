// The count build's react/jsx-runtime that counts each function component's
// renders by name into globalThis.componentRenders. Count builds only.
import type { ElementType, FunctionComponent } from 'react'
import * as real from 'react/jsx-runtime'

declare global {
  /** Each function component's renders by name, in a count build; unset in a timing build. */
  var componentRenders: Map<string, number> | undefined
}

const renders: Map<string, number> = new Map()
globalThis.componentRenders = renders

const wrapped = new WeakMap<FunctionComponent<unknown>, FunctionComponent<unknown>>()
const countedMemos = new WeakSet<object>()
const MEMO = Symbol.for('react.memo')

const countingOf = (fn: FunctionComponent<unknown>): FunctionComponent<unknown> => {
  const existing = wrapped.get(fn)
  if (existing !== undefined) return existing
  const name = fn.displayName ?? fn.name
  const counting: FunctionComponent<unknown> = (props) => {
    renders.set(name, (renders.get(name) ?? 0) + 1)
    return fn(props)
  }
  Object.defineProperty(counting, 'name', { value: name })
  wrapped.set(fn, counting)
  return counting
}

/** Whether `type` is a function component: a function whose prototype is no class component's. */
const isFunctionComponent = (type: unknown): type is FunctionComponent<unknown> => {
  if (typeof type !== 'function') return false
  const prototype: unknown = type.prototype
  return !(typeof prototype === 'object' && prototype !== null && 'isReactComponent' in prototype)
}

/** Counts the renders of the function component a `memo` wraps, once per memo. */
const countMemoized = (type: unknown): void => {
  if (typeof type !== 'object' || type === null || countedMemos.has(type)) return
  if (!('$$typeof' in type) || type.$$typeof !== MEMO || !('type' in type)) return
  if (!isFunctionComponent(type.type)) return
  type.type = countingOf(type.type)
  countedMemos.add(type)
}

const swap = (type: ElementType): ElementType => {
  if (isFunctionComponent(type)) return countingOf(type)
  countMemoized(type)
  return type
}

const jsx: typeof real.jsx = (type, props, key) => real.jsx(swap(type), props, key)
const jsxs: typeof real.jsxs = (type, props, key) => real.jsxs(swap(type), props, key)
const { Fragment } = real

export { Fragment, jsx, jsxs }
