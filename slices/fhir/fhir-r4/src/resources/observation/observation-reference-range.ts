import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import * as BackboneElement from '../../data-types/base/backbone-element.ts'
import * as FhirString from '../../data-types/base/fhir-string.ts'
import * as CodeableConcept from '../../data-types/complex/codeable-concept.ts'
import * as Quantity from '../../data-types/complex/quantity.ts'
import * as Range from '../../data-types/complex/range.ts'

const ObservationReferenceRangeStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    age: OrNullAsOptional(Schema.suspend(() => Range.Schema)),
    appliesTo: Schema.optionalWith(
      mutableEncoded(Schema.Array(Schema.suspend(() => CodeableConcept.Schema))),
      { default: (): readonly (typeof CodeableConcept.Schema.Type)[] => [] }
    ),
    high: OrNullAsOptional(Schema.suspend(() => Quantity.Schema)),
    low: OrNullAsOptional(Schema.suspend(() => Quantity.Schema)),
    text: FhirString.Optional,
    type: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
  })
)

const ObservationReferenceRangeSchema: Schema.Schema<
  typeof ObservationReferenceRangeStruct.Type,
  FhirR4.ObservationReferenceRange,
  never
> = ObservationReferenceRangeStruct

/** A decoded `Observation.referenceRange`. */
type Type = typeof ObservationReferenceRangeSchema.Type

/** Whether `range` states a low, a high or a text, as R4's `obs-3` asks. */
const hasLowHighOrText = ({ low, high, text }: Type): boolean =>
  low !== null || high !== null || text !== null

export { ObservationReferenceRangeSchema as Schema, hasLowHighOrText }
export type { Type }
