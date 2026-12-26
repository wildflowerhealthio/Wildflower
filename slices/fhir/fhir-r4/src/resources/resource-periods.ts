/**
 * Every `Period` a decoded resource carries, at any depth: found by
 * `fhir-r4`'s own `Period` schema rather than a list of field names, as
 * `ResourceReferences` finds references.
 *
 * @packageDocumentation
 */
import { Schema } from 'effect'

import * as Period from '../data-types/complex/period.ts'
import type { FhirResource } from './fhir-resource.ts'
import { collectTargets } from './resource-walk.ts'

const isPeriodSchema = Schema.is(Schema.typeSchema(Period.Schema))

/**
 * Whether a decoded value is a `Period`, as `fhir-r4`'s schema decides. The
 * key test only spares the schema check on the values that cannot be one.
 */
const isPeriod = (value: unknown): value is Period.Type =>
  typeof value === 'object' &&
  value !== null &&
  'start' in value &&
  'end' in value &&
  isPeriodSchema(value)

/** Every `Period` `resource` carries, at any depth, each before the periods nested in it. */
const collect = (resource: FhirResource): readonly Period.Type[] =>
  collectTargets(resource, '', isPeriod).map(({ target }) => target)

export { collect }
