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
import * as Ratio from '../../data-types/complex/ratio.ts'
import * as SimpleQuantity from '../../data-types/complex/simple-quantity.ts'

// `rate[x]` is two explicit fields rather than `choiceElementSetPassthroughFields`,
// as `Dosage.doseAndRate`'s is: its `SimpleQuantity` variant is named
// `rateQuantity` on the wire, not the `rateSimpleQuantity` the helper derives.
const MedicationAdministrationDosageStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    text: FhirString.Optional,
    site: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
    route: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
    method: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
    dose: OrNullAsOptional(Schema.suspend(() => SimpleQuantity.Schema)),
    rateRatio: OrNullAsOptional(Schema.suspend(() => Ratio.Schema)),
    rateQuantity: OrNullAsOptional(Schema.suspend(() => SimpleQuantity.Schema)),
  })
)

/**
 * Wire schema for FHIR R4 `MedicationAdministration.dosage` — how one dose was
 * given: its amount, or its rate for an infusion, and the site, route and
 * method. Its own backbone element, not the `Dosage` datatype.
 *
 * @remarks
 * Invariant `mad-1` (a dosage states a `dose` or a rate) is not enforced, and
 * `rate[x]` is not guarded to one slot.
 */
const MedicationAdministrationDosageSchema: Schema.Schema<
  typeof MedicationAdministrationDosageStruct.Type,
  FhirR4.MedicationAdministrationDosage,
  never
> = MedicationAdministrationDosageStruct

export { MedicationAdministrationDosageSchema as Schema }
