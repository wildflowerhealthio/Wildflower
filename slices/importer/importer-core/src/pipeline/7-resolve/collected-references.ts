/**
 * Collected references: every reference a resource carries, the same array
 * for the same resource.
 *
 * @packageDocumentation
 */
import { type FhirResource, ResourceReferences } from '@wildflowerhealthio/fhir-r4/resources'
import { Memo } from '@wildflowerhealthio/kitchen-sink'

/**
 * Each resource's references, by the resource.
 *
 * @remarks
 * The one mutable value of the module, private to it and written only by
 * {@link collectedReferencesOf}.
 */
const collected = Memo.make<readonly ResourceReferences.ReferenceAt[]>()

/**
 * Every reference `resource` carries, at any depth, at its path
 * (`ResourceReferences.collect`): the same array each time for the same
 * resource.
 */
const collectedReferencesOf = (resource: FhirResource): readonly ResourceReferences.ReferenceAt[] =>
  Memo.getOrWorkOut(collected, [resource], () => ResourceReferences.collect(resource))

export { collectedReferencesOf }
