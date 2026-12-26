/**
 * The resources a resource contains (`contained`), and whether each is tied
 * to the resource that contains it, as R4's `dom-3` asks.
 *
 * @packageDocumentation
 */
import { Option, Schema } from 'effect'

import type { FhirResource } from './fhir-resource.ts'
import * as ResourceReferences from './resource-references.ts'
import { collectTargets } from './resource-walk.ts'

/**
 * One resource `container` contains, at `index` of its `contained`: its
 * `id`, by which a reference names it as `#<id>`, and the literal of every
 * reference it holds.
 */
interface ContainedResource {
  readonly container: FhirResource
  readonly index: number
  readonly id: Option.Option<string>
  readonly heldLiterals: readonly string[]
}

/** The literal a resource holds a reference to its container by. */
const CONTAINER_LITERAL = '#'

/** A contained resource as far as its id: `contained` is passed through undecoded. */
const decodeContainedId = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }))

/** A reference with a literal, as undecoded JSON holds one. */
const isLiteralReferenceJson = Schema.is(Schema.Struct({ reference: Schema.String }))

/** The literal of every reference in the undecoded JSON of a contained resource. */
const heldLiteralsOf = (containedJson: unknown): readonly string[] =>
  collectTargets(containedJson, '', isLiteralReferenceJson).map(({ target }) => target.reference)

/** Every resource `container` contains, in order; none for a `Binary`, which contains none. */
const collect = (container: FhirResource): readonly ContainedResource[] =>
  'contained' in container
    ? container.contained.map((containedJson, index) => ({
        container,
        index,
        id: Option.map(decodeContainedId(containedJson), ({ id }) => id),
        heldLiterals: heldLiteralsOf(containedJson),
      }))
    : []

/**
 * The literals of the references `container` holds outside the contained
 * resource at `index`: its own, and those of the other resources it
 * contains.
 */
const literalsElsewhereIn = (container: FhirResource, index: number): readonly string[] => [
  ...ResourceReferences.collect(container).flatMap(({ path, reference }) =>
    path.startsWith('contained') || reference.reference === null ? [] : [reference.reference]
  ),
  ...collect(container)
    .filter((contained) => contained.index !== index)
    .flatMap(({ heldLiterals }) => heldLiterals),
]

/**
 * Whether `contained` keeps R4's `dom-3`: something elsewhere in its
 * container refers to it (`#<id>`), or it refers to its container (`#`).
 * A contained resource referenced only by itself does not.
 */
const isTiedToContainer = ({ container, index, id, heldLiterals }: ContainedResource): boolean =>
  heldLiterals.includes(CONTAINER_LITERAL) ||
  Option.exists(id, (containedId) =>
    literalsElsewhereIn(container, index).includes(`${CONTAINER_LITERAL}${containedId}`)
  )

export { collect, isTiedToContainer }
export type { ContainedResource }
