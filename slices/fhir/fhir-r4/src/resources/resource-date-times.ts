/**
 * Every date and time a decoded resource carries, at any depth: every value
 * its schema decoded to a `DateTime`.
 *
 * @packageDocumentation
 */
import { DateTime } from 'effect'

import type { FhirResource } from './fhir-resource.ts'
import { collectTargets } from './resource-walk.ts'

/** Every `DateTime` `resource` carries, at any depth. */
const collect = (resource: FhirResource): readonly DateTime.DateTime[] =>
  collectTargets(resource, '', DateTime.isDateTime).map(({ target }) => target)

export { collect }
