/**
 * A logical reference map: values held under logical references, two that
 * name one record being one key (`LogicalReference.key`). It holds each
 * reference beside its value, since a reader gets the reference back
 * ({@link entries}, {@link map}) and the key is only its spelling.
 *
 * @packageDocumentation
 */
import { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { HashMap, Option } from 'effect'

/**
 * A map from logical references to values of `Value`.
 *
 * @typeParam Value - The values held
 */
type Type<Value> = HashMap.HashMap<
  LogicalReference.Key,
  readonly [logicalReference: LogicalReference.Type, value: Value]
>

/** The map of `entries`: each logical reference beside the value held under it. */
const fromEntries = <Value>(
  entries: Iterable<readonly [logicalReference: LogicalReference.Type, value: Value]>
): Type<Value> =>
  HashMap.fromIterable(
    Array.from(entries, (entry) => [LogicalReference.key(entry[0]), entry] as const)
  )

/** Each logical reference `logicalReferenceMap` holds a value under, beside that value. */
const entries = <Value>(
  logicalReferenceMap: Type<Value>
): readonly (readonly [logicalReference: LogicalReference.Type, value: Value])[] =>
  HashMap.toValues(logicalReferenceMap)

/** The value `logicalReferenceMap` holds under `logicalReference`; `None` when it holds none. */
const get = <Value>(
  logicalReferenceMap: Type<Value>,
  logicalReference: LogicalReference.Type
): Option.Option<Value> =>
  HashMap.get(logicalReferenceMap, LogicalReference.key(logicalReference)).pipe(
    Option.map(([, value]) => value)
  )

/** The map of what `transform` gives of each value `logicalReferenceMap` holds, under the logical reference that value is held under. */
const map = <Value, Transformed>(
  logicalReferenceMap: Type<Value>,
  transform: (value: Value, logicalReference: LogicalReference.Type) => Transformed
): Type<Transformed> =>
  HashMap.map(
    logicalReferenceMap,
    ([logicalReference, value]) => [logicalReference, transform(value, logicalReference)] as const
  )

export { entries, fromEntries, get, map }
export type { Type }
