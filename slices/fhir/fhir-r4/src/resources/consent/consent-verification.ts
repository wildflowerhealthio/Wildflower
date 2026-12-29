import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { DateTimeSchema } from '../../data-types/base/primitives.ts'
import { BackboneElement, IdentifierAndReference } from '../../data-types/index.ts'

const ConsentVerificationStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    verified: Schema.Boolean,
    verifiedWith: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
    verificationDate: OrNullAsOptional(DateTimeSchema),
  })
)

/**
 * Wire schema for FHIR R4 `Consent.verification` — whether the consent was
 * confirmed with the person it is about, by whom and when.
 *
 * @remarks
 * `verified` is required (1..1). `verificationDate` decodes to a
 * `FhirDateTime`.
 */
const ConsentVerificationSchema: Schema.Schema<
  typeof ConsentVerificationStruct.Type,
  FhirR4.ConsentVerification,
  never
> = ConsentVerificationStruct

export { ConsentVerificationSchema as Schema }
