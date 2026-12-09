import { AnnotateArrayWithArbitrary } from '@wildflowerhealthio/kitchen-sink/schema'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, Schema } from 'effect'
import * as fc from 'fast-check'
import { describe, expect, test } from 'vite-plus/test'

import {
  Code,
  CodeableConcept,
  Coding,
  ContactPoint,
  Datatype,
  FhirString,
  IdentifierAndReference,
  Meta,
  Period,
} from '../../data-types/index.ts'
import * as Endpoint from './endpoint.ts'

// ---------------------------------------------------------------------------
// Decomposed wire-format proof (see observation.test.ts): each property
// generates one field group from the component schema the struct embeds,
// spreads it over a fixed shell, and round-trips the WHOLE Endpoint.
// ---------------------------------------------------------------------------

const sampleEndpoint: typeof Endpoint.Schema.Type = {
  resourceType: 'Endpoint',
  id: 'endpoint-1',
  implicitRules: null,
  language: null,
  meta: null,
  contained: [],
  extension: [],
  modifierExtension: [],
  text: null,
  identifier: [],
  status: 'active',
  connectionType: {
    id: null,
    extension: [],
    system: new URL('http://terminology.hl7.org/CodeSystem/endpoint-connection-type'),
    version: null,
    code: Schema.decodeSync(Code)('hl7-fhir-rest'),
    display: null,
    userSelected: null,
  },
  name: null,
  managingOrganization: null,
  contact: [],
  period: null,
  payloadType: [],
  payloadMimeType: [],
  address: 'https://fhir.example/r4',
  header: [],
}

/** The wire form of {@link sampleEndpoint}: its 1..1 and 1..* elements, nothing else. */
const minimalWire = {
  resourceType: 'Endpoint',
  id: 'endpoint-1',
  status: 'active',
  connectionType: {
    system: 'http://terminology.hl7.org/CodeSystem/endpoint-connection-type',
    code: 'hl7-fhir-rest',
  },
  payloadType: [],
  address: 'https://fhir.example/r4',
}

const roundTrip = (endpoint: typeof Endpoint.Schema.Type): void => {
  const fhir = Schema.encodeSync(Endpoint.Schema)(endpoint)
  const decoded = Schema.decodeSync(Endpoint.Schema)(fhir)
  expect(decoded).toSchemaEqual(Endpoint.Schema, endpoint)
}

/** `wire` decoded and encoded again: what a read-then-write sends back. */
const reEncoded = (wire: unknown): typeof Endpoint.Schema.Encoded =>
  Schema.encodeSync(Endpoint.Schema)(Schema.decodeUnknownSync(Endpoint.Schema)(wire))

const overrideArb = <Fields extends Schema.Struct.Fields>(
  fields: Fields
): fc.Arbitrary<Schema.Schema.Type<Schema.Struct<Fields>>> => Arbitrary.make(Schema.Struct(fields))

describe('FhirR4Endpoint', () => {
  test('decodes the minimal wire form, defaulting every absent field', () => {
    expect(Schema.decodeUnknownSync(Endpoint.Schema)(minimalWire)).toSchemaEqual(
      Endpoint.Schema,
      sampleEndpoint
    )
  })

  test('encode-decode round-trip with shell endpoint', () => {
    roundTrip(sampleEndpoint)
  })

  test.each(['status', 'connectionType', 'payloadType', 'address'] as const)(
    'rejects an endpoint with no %s — the spec requires it',
    (element) => {
      const { [element]: _dropped, ...without } = minimalWire
      expect(Schema.decodeUnknownEither(Endpoint.Schema)(without)._tag).toBe('Left')
    }
  )

  test('rejects a status outside the EndpointStatus value set', () => {
    expect(
      Schema.decodeUnknownEither(Endpoint.Schema)({ ...minimalWire, status: 'retired' })._tag
    ).toBe('Left')
  })

  // R4 makes `payloadType` 1..*; the client requires the array, not an entry.
  test('decodes an empty payloadType', () => {
    expect(Schema.decodeUnknownSync(Endpoint.Schema)(minimalWire).payloadType).toEqual([])
  })

  describe('address', () => {
    test.each([
      { reason: 'an absolute URL', address: 'https://fhir.example/r4' },
      {
        reason: 'a launch URL template with placeholders',
        address: 'http://localhost:5173/?launch={launch}&iss={origin}',
      },
      { reason: 'a URL relative to the server base', address: 'Endpoint/other' },
      { reason: 'an mllp URL', address: 'mllp://hl7.example:2575' },
    ])('keeps $reason byte for byte through decode → encode', ({ address }) => {
      expect(reEncoded({ ...minimalWire, address }).address).toBe(address)
    })

    // The spec forbids an empty primitive; the registry's `url` schema does not.
    test('decodes an empty address', () => {
      expect(reEncoded({ ...minimalWire, address: '' }).address).toBe('')
    })

    test('rejects an address holding whitespace', () => {
      expect(
        Schema.decodeUnknownEither(Endpoint.Schema)({
          ...minimalWire,
          address: 'https://fhir.example/r4 extra',
        })._tag
      ).toBe('Left')
    })
  })

  test('carries extensions through decode → encode', () => {
    // Arrange: the subtitle and icon a catalog entry keeps as extensions, each
    // with the empty `extension` this client always writes on one
    const wire = {
      ...minimalWire,
      extension: [
        {
          extension: [],
          url: 'https://extensions.example/subtitle',
          valueString: 'Track your lifts',
        },
        {
          extension: [],
          url: 'https://extensions.example/icon',
          valueUrl: 'https://apps.example/icon.png',
        },
      ],
    }

    // Act / Assert
    expect(reEncoded(wire).extension).toEqual(wire.extension)
  })

  test('property: status round-trips', () => {
    fc.assert(
      fc.property(overrideArb({ status: Endpoint.StatusSchema }), (override) =>
        roundTrip({ ...sampleEndpoint, ...override })
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  test('property: identifier[] round-trips', () => {
    fc.assert(
      fc.property(
        overrideArb({
          identifier: Schema.Array(IdentifierAndReference.IdentifierSchema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
        }),
        (override) => roundTrip({ ...sampleEndpoint, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: connectionType and payloadType round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          connectionType: Coding.Schema,
          payloadType: Schema.Array(CodeableConcept.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
        }),
        (override) => roundTrip({ ...sampleEndpoint, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: managingOrganization, contact[] and period round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          managingOrganization: Schema.NullOr(IdentifierAndReference.ReferenceSchema),
          contact: Schema.Array(ContactPoint.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
          period: Schema.NullOr(Period.Schema),
        }),
        (override) => roundTrip({ ...sampleEndpoint, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: shell primitives round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          name: Schema.NullOr(FhirString.Schema),
          payloadMimeType: Schema.Array(Code).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 })),
          address: Datatype.baseSchemas.url,
          header: Schema.Array(FhirString.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
          language: Schema.NullOr(Code),
          implicitRules: Schema.NullOr(Schema.URL),
          meta: Schema.NullOr(Meta.Schema),
        }),
        (override) => roundTrip({ ...sampleEndpoint, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
