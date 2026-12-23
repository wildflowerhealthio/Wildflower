/**
 * Every `Quantity` a decoded resource carries, at any depth, a
 * `SimpleQuantity`, an `Age` and a `Duration` among them: found by
 * `fhir-r4`'s own schemas rather than a list of field names, as
 * `ResourceReferences` finds references.
 *
 * @packageDocumentation
 */
import { Schema } from 'effect'

import * as Quantity from '../data-types/complex/quantity.ts'
import * as SimpleQuantity from '../data-types/complex/simple-quantity.ts'
import type { FhirResource } from './fhir-resource.ts'
import { collectTargets } from './resource-walk.ts'

/** A decoded quantity of any kind: a `SimpleQuantity` has no `comparator`. */
type AnyQuantity = Quantity.Type | typeof SimpleQuantity.Schema.Type

const isQuantitySchema = Schema.is(Schema.typeSchema(Quantity.Schema))

const isSimpleQuantitySchema = Schema.is(Schema.typeSchema(SimpleQuantity.Schema))

/**
 * Whether a decoded value is a quantity, as `fhir-r4`'s schemas decide. The
 * key test only spares the schema check on the values that cannot be one,
 * a `Coding` among them.
 */
const isQuantity = (value: unknown): value is AnyQuantity =>
  typeof value === 'object' &&
  value !== null &&
  'value' in value &&
  'unit' in value &&
  'code' in value &&
  (isQuantitySchema(value) || isSimpleQuantitySchema(value))

/** Every quantity `resource` carries, at any depth, each before the quantities nested in it. */
const collect = (resource: FhirResource): readonly AnyQuantity[] =>
  collectTargets(resource, '', isQuantity).map(({ target }) => target)

export { collect }
export type { AnyQuantity }
