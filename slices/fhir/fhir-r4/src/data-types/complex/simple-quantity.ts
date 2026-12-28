import { Predicate, Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { registerDatatypeSchema } from '../base/datatype-registry.ts'
import * as Element from '../base/element.ts'
import * as FhirString from '../base/fhir-string.ts'

// SimpleQuantity is a Quantity without `comparator`. FhirR4's TS types alias
// it to `Quantity`, so the wire shape is identical apart from the absent
// `comparator` field. Spread `Element.fields` so wire `id` / `extension`
// survive a round-trip (matches every other complex fhir-r4 schema).
const SimpleQuantityStruct = mutableEncoded(
  StructNoContext({
    ...Element.fields,
    code: OrNullAsOptional(Schema.String),
    system: OrNullAsOptional(Schema.String),
    unit: FhirString.Optional,
    value: OrNullAsOptional(Schema.Finite),
  })
)

const SimpleQuantitySchema: Schema.Schema<
  typeof SimpleQuantityStruct.Type,
  FhirR4.Quantity,
  never
> = SimpleQuantityStruct

registerDatatypeSchema('SimpleQuantity', SimpleQuantitySchema)

/** A decoded `SimpleQuantity`. */
type Type = typeof SimpleQuantitySchema.Type

const isSimpleQuantitySchema = Schema.is(Schema.typeSchema(SimpleQuantitySchema))

/**
 * Whether a decoded value is a `SimpleQuantity`, as its schema decides. The
 * key tests only spare the schema check on the values that cannot be one, a
 * `Coding` among them.
 */
const is = (value: unknown): value is Type =>
  Predicate.hasProperty(value, 'value') &&
  Predicate.hasProperty(value, 'unit') &&
  isSimpleQuantitySchema(value)

export { SimpleQuantitySchema as Schema, is }
export type { Type }
