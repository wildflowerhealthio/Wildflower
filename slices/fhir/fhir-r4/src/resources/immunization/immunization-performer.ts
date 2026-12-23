import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import * as BackboneElement from '../../data-types/base/backbone-element.ts'
import * as CodeableConcept from '../../data-types/complex/codeable-concept.ts'
import * as IdentifierAndReference from '../../data-types/complex/identifier-and-reference.ts'

const ImmunizationPerformerStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    function: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
    actor: Schema.suspend(() => IdentifierAndReference.ReferenceSchema),
  })
)

/**
 * Wire schema for FHIR R4 `Immunization.performer` — who gave the vaccine,
 * and in what role (ordering or administering).
 *
 * @remarks
 * `actor` is required (1..1); `function` is optional.
 */
const ImmunizationPerformerSchema: Schema.Schema<
  typeof ImmunizationPerformerStruct.Type,
  FhirR4.ImmunizationPerformer,
  never
> = ImmunizationPerformerStruct

export { ImmunizationPerformerSchema as Schema }
