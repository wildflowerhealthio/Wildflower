import { Schema } from 'effect'

import { StructNoContext, mutableEncoded } from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { BackboneElement, IdentifierAndReference } from '../../data-types/index.ts'

/**
 * FHIR R4 value set for `Consent.provision.data.meaning` (the
 * `consent-data-meaning` binding): instance | related | dependents |
 * authoredby.
 */
const MeaningSchema = Schema.Literal('instance', 'related', 'dependents', 'authoredby')

const ConsentProvisionDataStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    meaning: MeaningSchema,
    reference: Schema.suspend(() => IdentifierAndReference.ReferenceSchema),
  })
)

/**
 * Wire schema for FHIR R4 `Consent.provision.data` — a resource the rule
 * controls, and how it relates to the data the rule names.
 *
 * @remarks
 * `meaning` and `reference` are both required (1..1).
 */
const ConsentProvisionDataSchema: Schema.Schema<
  typeof ConsentProvisionDataStruct.Type,
  FhirR4.ConsentProvisionData,
  never
> = ConsentProvisionDataStruct

export { ConsentProvisionDataSchema as Schema, MeaningSchema }
