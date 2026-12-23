import { Schema } from 'effect'

import { StructNoContext, mutableEncoded } from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import * as BackboneElement from '../../data-types/base/backbone-element.ts'
import * as CodeableConcept from '../../data-types/complex/codeable-concept.ts'
import * as IdentifierAndReference from '../../data-types/complex/identifier-and-reference.ts'

const ConditionEvidenceStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    code: Schema.optionalWith(
      mutableEncoded(Schema.Array(Schema.suspend(() => CodeableConcept.Schema))),
      { default: (): readonly (typeof CodeableConcept.Schema.Type)[] => [] }
    ),
    detail: Schema.optionalWith(
      mutableEncoded(Schema.Array(Schema.suspend(() => IdentifierAndReference.ReferenceSchema))),
      { default: (): readonly (typeof IdentifierAndReference.ReferenceSchema.Type)[] => [] }
    ),
  })
)

/**
 * Wire schema for FHIR R4 `Condition.evidence` — the manifestations or
 * symptoms behind the condition, coded or as references to the records that
 * show them.
 *
 * @remarks
 * Both elements are optional. R4's `con-2` ("evidence SHALL have code or
 * details") is not enforced, so an empty evidence entry decodes.
 */
const ConditionEvidenceSchema: Schema.Schema<
  typeof ConditionEvidenceStruct.Type,
  FhirR4.ConditionEvidence,
  never
> = ConditionEvidenceStruct

export { ConditionEvidenceSchema as Schema }
