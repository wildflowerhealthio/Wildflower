/**
 * The `contained` field: the resources a resource holds inside itself, and
 * whether each is tied to the resource that holds it, as R4's `dom-3` asks.
 *
 * @remarks
 * A contained resource has no life of its own: it cannot be read or searched
 * for, only reached by a reference from the resource around it. A
 * prescription may hold its `Medication` as `{ id: 'med-1', … }` in
 * `contained` and name it by `medicationReference: { reference: '#med-1' }`.
 * Contained but named by nothing, that `Medication` is data no reader
 * reaches, which is what `dom-3` forbids. The other way round, a contained
 * resource may name the one holding it, by the reference `#`.
 *
 * @packageDocumentation
 */
import { Option, Predicate, Schema } from 'effect'

import type { FhirResource } from '../fhir-resource.ts'
import { collectTargets } from '../resource-walk.ts'

/** A resource whose type has a `contained` field. */
type Container = Extract<FhirResource, { readonly contained: readonly unknown[] }>

/** One resource `container` contains, as its undecoded JSON. */
interface ContainedResource {
  readonly container: Container
  readonly json: unknown
}

/** What a contained resource names the resource holding it by. */
const CONTAINER_LITERAL = '#'

/** The `id` of a contained resource, which is passed through undecoded. */
const decodeContainedId = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }))

/** Whether `text` is one of the strings in `value`, at any depth. */
const holdsText = (value: unknown, text: string): boolean =>
  collectTargets(value, Predicate.isString).some(({ value: held }) => held === text)

/** Every resource `resource` contains, in order; none for a `Binary`, which has no `contained`. */
const collect = (resource: FhirResource): readonly ContainedResource[] =>
  'contained' in resource ? resource.contained.map((json) => ({ container: resource, json })) : []

/**
 * Whether a contained resource keeps `dom-3`: something else in its
 * container names it (`#<id>`), or it names its container (`#`). One named
 * only by itself does not.
 *
 * @remarks
 * Any string counts as naming it, not only a `Reference`'s, since `dom-3`
 * also accepts a `canonical`, `uri` or `url`.
 */
const isTiedToContainer = ({ container, json }: ContainedResource): boolean => {
  const restOfContainer = {
    ...container,
    contained: container.contained.filter((other) => other !== json),
  }
  return (
    holdsText(json, CONTAINER_LITERAL) ||
    Option.exists(decodeContainedId(json), ({ id }) =>
      holdsText(restOfContainer, `${CONTAINER_LITERAL}${id}`)
    )
  )
}

export { collect, isTiedToContainer }
export type { ContainedResource }
