import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { DateTimeSchema } from '../../data-types/base/primitives.ts'
import { Annotation, BackboneElement, CodeableConcept, FhirString } from '../../data-types/index.ts'

/**
 * FHIR R4 value set for `AllergyIntolerance.reaction.severity` (the
 * `reaction-event-severity` binding): mild | moderate | severe.
 */
const SeveritySchema = Schema.Literal('mild', 'moderate', 'severe')

const AllergyIntoleranceReactionStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    substance: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
    manifestation: mutableEncoded(Schema.Array(Schema.suspend(() => CodeableConcept.Schema))),
    description: FhirString.Optional,
    onset: OrNullAsOptional(DateTimeSchema),
    severity: OrNullAsOptional(SeveritySchema),
    exposureRoute: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
    note: Schema.optionalWith(
      mutableEncoded(Schema.Array(Schema.suspend(() => Annotation.Schema))),
      { default: (): readonly (typeof Annotation.Schema.Type)[] => [] }
    ),
  })
)

/**
 * Wire schema for FHIR R4 `AllergyIntolerance.reaction` — one adverse
 * reaction event: what it showed as, to which substance, when, and how bad.
 *
 * @remarks
 * `manifestation` is required (1..*), as a plain array whose non-emptiness
 * is not enforced.
 */
const AllergyIntoleranceReactionSchema: Schema.Schema<
  typeof AllergyIntoleranceReactionStruct.Type,
  FhirR4.AllergyIntoleranceReaction,
  never
> = AllergyIntoleranceReactionStruct

export { AllergyIntoleranceReactionSchema as Schema, SeveritySchema }
