/**
 * Differences of: the top-level fields where an incoming record says
 * something other than the existing record it merges into.
 *
 * @packageDocumentation
 */
import { diffJson, normalizedFieldsOf } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { HashSet, Option, type Record } from 'effect'

import * as Difference from '../difference.ts'
import * as ComparableReferences from './comparable-references.ts'

/**
 * The top-level wire keys that are never a difference: no field a reviewer
 * takes.
 *
 * @remarks
 * `text` is the narrative written for the resource it sits in. Taken into
 * another record it would describe fields that record does not hold.
 */
const NEVER_A_DIFFERENCE: ReadonlySet<string> = new Set([
  'resourceType',
  'id',
  'meta',
  'identifier',
  'text',
])

/**
 * `resource`'s top-level fields, as `normalizedEncode` writes them.
 *
 * @throws When `resource` does not encode through its own schema. Every
 *   resource here was decoded by that schema, so that is a defect.
 */
const fieldsOf = (resource: FhirResource): Record.ReadonlyRecord<string, unknown> =>
  Option.getOrThrowWith(
    normalizedFieldsOf(resource),
    () => new Error(`A decoded ${resource.resourceType} does not encode through its schema`)
  )

/** Whether a wire value says something: neither absent nor an empty list. */
const hasValue = (value: unknown): boolean =>
  value !== undefined && value !== null && !(Array.isArray(value) && value.length === 0)

/** The differences of `incoming` from `existing`, worked out ({@link differencesOf}). */
const differencesWorkedOut = (
  incoming: FhirResource,
  existing: FhirResource,
  comparable: ComparableReferences.Type
): readonly Difference.Type[] => {
  const incomingFields = fieldsOf(ComparableReferences.comparableResourceOf(comparable, incoming))
  const existingFields = fieldsOf(ComparableReferences.comparableResourceOf(comparable, existing))
  const differing = HashSet.fromIterable(
    diffJson(existingFields, incomingFields).flatMap(({ path: [field] }) =>
      typeof field === 'string' ? [field] : []
    )
  )
  return Object.keys(incomingFields)
    .filter(
      (field) =>
        HashSet.has(differing, field) &&
        !NEVER_A_DIFFERENCE.has(field) &&
        hasValue(incomingFields[field])
    )
    .map((field) =>
      hasValue(existingFields[field])
        ? Difference.Overwrites({ field })
        : Difference.FillsGap({ field })
    )
}

/**
 * Each result of {@link differencesWorkedOut}, by the identity of its
 * incoming resource, then its existing resource, then its comparable
 * references.
 *
 * @remarks
 * The one mutable value of the folder, private to this module and written
 * only by {@link differencesOf}: a resource and a comparable references
 * value are never changed once made, so the result held under them stays
 * theirs, and an entry is collected with its key.
 */
const workedOut = new WeakMap<
  FhirResource,
  WeakMap<FhirResource, WeakMap<ComparableReferences.Type, readonly Difference.Type[]>>
>()

/** What `map` holds at `key`, first set there from `make` when it holds nothing. */
const getOrSet = <K extends object, V>(map: WeakMap<K, V>, key: K, make: () => V): V => {
  const held = map.get(key)
  if (held !== undefined) return held
  const made = make()
  map.set(key, made)
  return made
}

/**
 * The differences of `incoming` from `existing`: each top-level field that
 * differs between them (`diffJson`) and that `incoming` has a value for, in
 * the order `incoming`'s schema encodes its fields, filling a gap when
 * `existing` has no value for it and overwriting one otherwise.
 *
 * @param incoming - The incoming record merged in
 * @param existing - The existing record it merges into, as it stands
 * @param comparable - How the references of both are compared
 *   (`ComparableReferences`): by what they name, not by their literal
 *
 * @remarks
 * `resourceType`, `id`, `meta`, `identifier` and `text` are never a
 * difference. The identifiers a merge adds are those `existing` lacks
 * (`IdentifierUnion.missingFrom`), whatever the differences are. The same
 * three arguments always give the same list.
 */
const differencesOf = (
  incoming: FhirResource,
  existing: FhirResource,
  comparable: ComparableReferences.Type
): readonly Difference.Type[] => {
  const byComparable = getOrSet(
    getOrSet(workedOut, incoming, () => new WeakMap()),
    existing,
    () => new WeakMap()
  )
  return getOrSet(byComparable, comparable, () =>
    differencesWorkedOut(incoming, existing, comparable)
  )
}

export { differencesOf }
