/**
 * A logical reference map: values held under logical references, two that
 * name one record being one key (`LogicalReference.key`).
 *
 * @remarks
 * A reader of a map gets each logical reference back beside its value
 * ({@link entries}, {@link map}), so the map holds the reference with the
 * value: the key it is held under is only its spelling.
 *
 * An import holds two: the server resources found for the target of each
 * of its external references, by identifier (its candidates, a
 * `Type<readonly FhirResourceWithId[]>`), and those graded once into the
 * target's matches (a `Type<readonly ResourceMatch.Type[]>`).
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
