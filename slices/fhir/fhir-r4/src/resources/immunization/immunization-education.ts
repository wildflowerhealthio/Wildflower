import type { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import * as BackboneElement from '../../data-types/base/backbone-element.ts'
import * as FhirString from '../../data-types/base/fhir-string.ts'
import { DateTimeSchema, UriSchema } from '../../data-types/base/primitives.ts'

const ImmunizationEducationStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    documentType: FhirString.Optional,
    reference: OrNullAsOptional(UriSchema),
    publicationDate: OrNullAsOptional(DateTimeSchema),
    presentationDate: OrNullAsOptional(DateTimeSchema),
  })
)

/**
 * Wire schema for FHIR R4 `Immunization.education` — the educational
 * material (a vaccine information statement) the patient was given.
 *
 * @remarks
 * Every element is optional. The spec's `imm-1` invariant — `documentType`
 * or `reference` is present — is not enforced.
 */
const ImmunizationEducationSchema: Schema.Schema<
  typeof ImmunizationEducationStruct.Type,
  FhirR4.ImmunizationEducation,
  never
> = ImmunizationEducationStruct

export { ImmunizationEducationSchema as Schema }
