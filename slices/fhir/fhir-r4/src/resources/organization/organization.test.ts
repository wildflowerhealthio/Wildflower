import { AnnotateArrayWithArbitrary } from '@wildflowerhealthio/kitchen-sink/schema'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, Schema } from 'effect'
import * as fc from 'fast-check'
import { describe, expect, test } from 'vite-plus/test'

import { Code } from '../../data-types/base/code.ts'
import * as FhirString from '../../data-types/base/fhir-string.ts'
import {
  Address,
  CodeableConcept,
  ContactPoint,
  IdentifierAndReference,
  Meta,
} from '../../data-types/index.ts'
import * as OrganizationContact from './organization-contact.ts'
import * as Organization from './organization.ts'

// ---------------------------------------------------------------------------
// Decomposed wire-format proof (see observation.test.ts for the rationale):
// one property per field over a fixed shell, each encoding/decoding the WHOLE
// Organization through `Organization.Schema`.
// ---------------------------------------------------------------------------

const sampleOrganization: typeof Organization.Schema.Type = {
  resourceType: 'Organization',
  id: 'organization-id',
  implicitRules: null,
  language: null,
  meta: null,
  contained: [],
  extension: [],
  modifierExtension: [],
  text: null,
  identifier: [],
  active: null,
  type: [],
  name: null,
  alias: [],
  telecom: [],
  address: [],
  partOf: null,
  contact: [],
  endpoint: [],
}

const roundTrip = (organization: typeof Organization.Schema.Type): void => {
  const fhir = Schema.encodeSync(Organization.Schema)(organization)
  const decoded = Schema.decodeSync(Organization.Schema)(fhir)
  expect(decoded).toSchemaEqual(Organization.Schema, organization)
}

const overrideArb = <Fields extends Schema.Struct.Fields>(
  fields: Fields
): fc.Arbitrary<Schema.Schema.Type<Schema.Struct<Fields>>> => Arbitrary.make(Schema.Struct(fields))

describe('FhirR4Organization', () => {
  test('encode-decode round-trip with shell organization', () => {
    roundTrip(sampleOrganization)
  })

  test('decodes the minimal wire form — only resourceType is required', () => {
    expect(
      Schema.decodeUnknownSync(Organization.Schema)({ resourceType: 'Organization' })
    ).toSchemaEqual(Organization.Schema, { ...sampleOrganization, id: null })
  })

  test('decodes a pharmacy as a source names one', () => {
    expect(
      Schema.decodeUnknownSync(Organization.Schema)({
        resourceType: 'Organization',
        name: 'Shoppers Drug Mart #1123',
        alias: ['Shoppers'],
        address: [{ line: ['123 Main St'], city: 'Toronto', state: 'ON' }],
      })
    ).toSchemaEqual(Organization.Schema, {
      ...sampleOrganization,
      id: null,
      name: 'Shoppers Drug Mart #1123',
      alias: ['Shoppers'],
      address: [
        Schema.decodeUnknownSync(Address.Schema)({
          line: ['123 Main St'],
          city: 'Toronto',
          state: 'ON',
        }),
      ],
    })
  })

  test('decodes a blank name as absent and drops a blank alias', () => {
    expect(
      Schema.decodeUnknownSync(Organization.Schema)({
        resourceType: 'Organization',
        name: '  ',
        alias: ['', 'LifeLabs'],
      })
    ).toSchemaEqual(Organization.Schema, {
      ...sampleOrganization,
      id: null,
      alias: ['LifeLabs'],
    })
  })

  test('property: identifier[] round-trips', () => {
    fc.assert(
      fc.property(
        overrideArb({
          identifier: Schema.Array(IdentifierAndReference.IdentifierSchema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
        }),
        (override) => roundTrip({ ...sampleOrganization, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: naming fields round-trip (name / alias[] / type[])', () => {
    fc.assert(
      fc.property(
        overrideArb({
          name: Schema.NullOr(FhirString.Schema),
          alias: Schema.Array(FhirString.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 })),
          type: Schema.Array(CodeableConcept.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
        }),
        (override) => roundTrip({ ...sampleOrganization, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: contact details round-trip (telecom[] / address[])', () => {
    fc.assert(
      fc.property(
        overrideArb({
          telecom: Schema.Array(ContactPoint.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
          address: Schema.Array(Address.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 })),
        }),
        (override) => roundTrip({ ...sampleOrganization, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: references round-trip (partOf / endpoint[])', () => {
    fc.assert(
      fc.property(
        overrideArb({
          partOf: Schema.NullOr(IdentifierAndReference.ReferenceSchema),
          endpoint: Schema.Array(IdentifierAndReference.ReferenceSchema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
        }),
        (override) => roundTrip({ ...sampleOrganization, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: contact backbone array round-trips', () => {
    fc.assert(
      fc.property(
        overrideArb({
          contact: Schema.Array(OrganizationContact.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
        }),
        (override) => roundTrip({ ...sampleOrganization, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: shell primitives round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          active: Schema.NullOr(Schema.Boolean),
          language: Schema.NullOr(Code),
          implicitRules: Schema.NullOr(Schema.URL),
          meta: Schema.NullOr(Meta.Schema),
        }),
        (override) => roundTrip({ ...sampleOrganization, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
