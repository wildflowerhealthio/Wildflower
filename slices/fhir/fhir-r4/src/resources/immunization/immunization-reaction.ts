import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import * as BackboneElement from '../../data-types/base/backbone-element.ts'
import { DateTimeSchema } from '../../data-types/base/primitives.ts'
import * as IdentifierAndReference from '../../data-types/complex/identifier-and-reference.ts'

const ImmunizationReactionStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    date: OrNullAsOptional(DateTimeSchema),
    detail: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
    reported: OrNullAsOptional(Schema.Boolean),
  })
)

/**
 * Wire schema for FHIR R4 `Immunization.reaction` — a reaction that followed
 * the vaccination: when it started, the `Observation` describing it, and
 * whether the patient reported it themselves.
 *
 * @remarks
 * Every element is optional.
 */
const ImmunizationReactionSchema: Schema.Schema<
  typeof ImmunizationReactionStruct.Type,
  FhirR4.ImmunizationReaction,
  never
> = ImmunizationReactionStruct

export { ImmunizationReactionSchema as Schema }
