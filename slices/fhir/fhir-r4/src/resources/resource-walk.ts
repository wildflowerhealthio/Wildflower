/**
 * The walk over every value a resource holds, at any depth, each at its
 * path: {@link valuesWithin} visits them, {@link collectTargets} and
 * {@link valuesOf} keep those a type guard accepts, and {@link mapTargets}
 * rewrites them. Values are found by a check on the value rather than a
 * list of field names, so one anywhere in a resource is reached.
 *
 * @packageDocumentation
 */
import type { FhirResource } from './fhir-resource.ts'

/** A value at its path: fields joined with `.`, array elements indexed with `[n]`, as in `performer[0].actor`. */
interface ValueAt<TValue> {
  readonly path: string
  readonly value: TValue
}

/** A value one step inside another, under the key that holds it. */
interface ChildAt extends ValueAt<unknown> {
  readonly key: string
}

/** Whether `value` is a record the decode built — not a `URL` or any other class instance. */
const isPlainRecord = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== 'object' || value === null) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const fieldPath = (parent: string, key: string): string =>
  parent.length === 0 ? key : `${parent}.${key}`

/** The values one step inside the value at `path`: an array's elements or a plain record's fields; none of anything else. */
const childrenOf = ({ path, value }: ValueAt<unknown>): readonly ChildAt[] => {
  if (Array.isArray(value)) {
    const elements: readonly unknown[] = value
    return elements.map((element, index) => ({
      key: String(index),
      path: `${path}[${index}]`,
      value: element,
    }))
  }
  if (!isPlainRecord(value)) return []
  return Object.entries(value).map(([key, field]) => ({
    key,
    path: fieldPath(path, key),
    value: field,
  }))
}

/** The value at `at`, then every value within it, at any depth, each before the values within it. */
const valuesWithin = function* (at: ValueAt<unknown>): Generator<ValueAt<unknown>> {
  yield at
  for (const child of childrenOf(at)) yield* valuesWithin(child)
}

/** Every value in `root` that `isTarget` accepts, `root` among them, each at its path from `root`. */
const collectTargets = <TTarget>(
  root: unknown,
  isTarget: (value: unknown) => value is TTarget
): readonly ValueAt<TTarget>[] => {
  const targets: ValueAt<TTarget>[] = []
  for (const { path, value } of valuesWithin({ path: '', value: root }))
    if (isTarget(value)) targets.push({ path, value })
  return targets
}

/** Every value a resource holds, at any depth, that `isTarget` accepts: `valuesOf(Period.is)` gives its periods. */
const valuesOf =
  <TTarget>(isTarget: (value: unknown) => value is TTarget) =>
  (resource: FhirResource): readonly TTarget[] =>
    collectTargets(resource, isTarget).map(({ value }) => value)

/**
 * The value at `at` with `rewrite` applied to every value in it that
 * `isTarget` accepts, each with its path. The walk carries on into what
 * `rewrite` returns, so a target nested in a target is reached too. Records
 * and arrays nothing changed in come back as themselves.
 */
const mapTargets = <TTarget>(
  at: ValueAt<unknown>,
  isTarget: (value: unknown) => value is TTarget,
  rewrite: (target: TTarget, path: string) => TTarget
): unknown => {
  const rewritten = isTarget(at.value) ? rewrite(at.value, at.path) : at.value
  const children = childrenOf({ path: at.path, value: rewritten })
  const mapped = children.map((child) => mapTargets(child, isTarget, rewrite))
  if (children.every(({ value }, index) => value === mapped[index])) return rewritten
  return Array.isArray(rewritten)
    ? mapped
    : Object.fromEntries(children.map(({ key }, index) => [key, mapped[index]]))
}

export { collectTargets, mapTargets, valuesOf }
