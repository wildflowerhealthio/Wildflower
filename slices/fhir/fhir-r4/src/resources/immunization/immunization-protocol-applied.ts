import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import * as BackboneElement from '../../data-types/base/backbone-element.ts'
import {
  filterForExclusiveChoiceElementSet,
  choiceElementSetPassthroughFields,
} from '../../data-types/base/choice-element-passthrough-fields.ts'
import * as ChoiceElementSet from '../../data-types/base/choice-element-set.ts'
import * as FhirString from '../../data-types/base/fhir-string.ts'
import * as CodeableConcept from '../../data-types/complex/codeable-concept.ts'
import * as IdentifierAndReference from '../../data-types/complex/identifier-and-reference.ts'

const ImmunizationProtocolAppliedStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    series: FhirString.Optional,
    authority: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
    targetDisease: Schema.optionalWith(
      mutableEncoded(Schema.Array(Schema.suspend(() => CodeableConcept.Schema))),
      { default: (): readonly (typeof CodeableConcept.Schema.Type)[] => [] }
    ),
    ...choiceElementSetPassthroughFields(
      'doseNumber',
      ChoiceElementSet.FhirR4SetChoices['Immunization.protocolApplied.doseNumber[x]']
    ),
    ...choiceElementSetPassthroughFields(
      'seriesDoses',
      ChoiceElementSet.FhirR4SetChoices['Immunization.protocolApplied.seriesDoses[x]']
    ),
  })
).pipe(
  filterForExclusiveChoiceElementSet(
    'doseNumber',
    ChoiceElementSet.FhirR4SetChoices['Immunization.protocolApplied.doseNumber[x]']
  ),
  filterForExclusiveChoiceElementSet(
    'seriesDoses',
    ChoiceElementSet.FhirR4SetChoices['Immunization.protocolApplied.seriesDoses[x]']
  )
)

/**
 * Wire schema for FHIR R4 `Immunization.protocolApplied` — the series the
 * dose belongs to: its name, who recommends it, the diseases it targets, which
 * dose this is (`doseNumber[x]`) and how many the series has (`seriesDoses[x]`).
 *
 * @remarks
 * `doseNumber[x]` and `seriesDoses[x]` (positiveInt | string) each allow at
 * most one populated slot. `doseNumber[x]` is 1..1 in the spec but not
 * required here, as no required choice element is.
 */
const ImmunizationProtocolAppliedSchema: Schema.Schema<
  typeof ImmunizationProtocolAppliedStruct.Type,
  FhirR4.ImmunizationProtocolApplied,
  never
> = ImmunizationProtocolAppliedStruct

export { ImmunizationProtocolAppliedSchema as Schema }
