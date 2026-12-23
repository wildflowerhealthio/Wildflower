import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import * as BackboneElement from '../../data-types/base/backbone-element.ts'
import * as Address from '../../data-types/complex/address.ts'
import * as CodeableConcept from '../../data-types/complex/codeable-concept.ts'
import * as ContactPoint from '../../data-types/complex/contact-point.ts'
import * as HumanName from '../../data-types/complex/human-name.ts'

// FHIR R4 `Organization.contact` — a person or party to contact for the
// organization, for a purpose (billing, administration, …). Every element is
// optional.
const OrganizationContactStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    purpose: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
    name: OrNullAsOptional(Schema.suspend(() => HumanName.Schema)),
    telecom: Schema.optionalWith(
      mutableEncoded(Schema.Array(Schema.suspend(() => ContactPoint.Schema))),
      { default: (): readonly (typeof ContactPoint.Schema.Type)[] => [] }
    ),
    address: OrNullAsOptional(Schema.suspend(() => Address.Schema)),
  })
)

const OrganizationContactSchema: Schema.Schema<
  typeof OrganizationContactStruct.Type,
  FhirR4.OrganizationContact,
  never
> = OrganizationContactStruct

export { OrganizationContactSchema as Schema }
