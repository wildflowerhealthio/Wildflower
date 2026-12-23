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

const ConditionStageStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    summary: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
    assessment: Schema.optionalWith(
      mutableEncoded(Schema.Array(Schema.suspend(() => IdentifierAndReference.ReferenceSchema))),
      { default: (): readonly (typeof IdentifierAndReference.ReferenceSchema.Type)[] => [] }
    ),
    type: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
  })
)

/**
 * Wire schema for FHIR R4 `Condition.stage` — a stage or grade of the
 * condition, usually assessed formally, and the assessments it rests on.
 *
 * @remarks
 * Every element is optional. R4's `con-1` ("Stage SHALL have summary or
 * assessment") is not enforced, so an empty stage decodes.
 */
const ConditionStageSchema: Schema.Schema<
  typeof ConditionStageStruct.Type,
  FhirR4.ConditionStage,
  never
> = ConditionStageStruct

export { ConditionStageSchema as Schema }
