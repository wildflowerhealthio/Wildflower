/**
 * The FHIR R4 side of extraction: a resource a source decoded, detached from
 * that source (no id, keyed by its first identifier, its references logical),
 * whether a decoder writes it so or detaches a server's record, and a
 * detached resource's references resolved by a file set's literal reference
 * map.
 *
 * @packageDocumentation
 */
export {
  adoptedReferenceOf,
  originalIdOf,
  randomResourceId,
  resolveReferences,
} from './adopt-resource.ts'
export * as DetachedResource from './detached-resource.ts'
export * as LiteralReferenceMap from './literal-reference-map.ts'
