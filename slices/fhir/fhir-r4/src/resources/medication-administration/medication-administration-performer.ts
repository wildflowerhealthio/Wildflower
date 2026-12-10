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

const MedicationAdministrationPerformerStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    function: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
    actor: Schema.suspend(() => IdentifierAndReference.ReferenceSchema),
  })
)

/**
 * Wire schema for FHIR R4 `MedicationAdministration.performer` — who gave the
 * dose, and in what role.
 *
 * @remarks
 * `actor` is required (1..1); `function` is optional.
 */
const MedicationAdministrationPerformerSchema: Schema.Schema<
  typeof MedicationAdministrationPerformerStruct.Type,
  FhirR4.MedicationAdministrationPerformer,
  never
> = MedicationAdministrationPerformerStruct

export { MedicationAdministrationPerformerSchema as Schema }
