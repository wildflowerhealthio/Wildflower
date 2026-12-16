import { AnnotateArrayWithArbitrary } from '@wildflowerhealthio/kitchen-sink/schema'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, Either, Schema } from 'effect'
import * as fc from 'fast-check'
import { describe, expect, test } from 'vite-plus/test'

import { Code } from '../../data-types/base/code.ts'
import * as FhirString from '../../data-types/base/fhir-string.ts'
import {
  Address,
  CodeableConcept,
  Coding,
  ContactPoint,
  IdentifierAndReference,
  Meta,
} from '../../data-types/index.ts'
import * as LocationHoursOfOperation from './location-hours-of-operation.ts'
import * as LocationPosition from './location-position.ts'
import * as Location from './location.ts'

// ---------------------------------------------------------------------------
// Decomposed wire-format proof (see observation.test.ts for the rationale):
// one property per field over a fixed shell, each encoding/decoding the WHOLE
// Location through `Location.Schema`.
// ---------------------------------------------------------------------------

const sampleLocation: typeof Location.Schema.Type = {
  resourceType: 'Location',
  id: 'location-id',
  implicitRules: null,
  language: null,
  meta: null,
  contained: [],
  extension: [],
  modifierExtension: [],
  text: null,
  identifier: [],
  status: null,
  operationalStatus: null,
  name: null,
  alias: [],
  description: null,
  mode: null,
  type: [],
  telecom: [],
  address: null,
  physicalType: null,
  position: null,
  managingOrganization: null,
  partOf: null,
  hoursOfOperation: [],
  availabilityExceptions: null,
  endpoint: [],
}

const roundTrip = (location: typeof Location.Schema.Type): void => {
  const fhir = Schema.encodeSync(Location.Schema)(location)
  const decoded = Schema.decodeSync(Location.Schema)(fhir)
  expect(decoded).toSchemaEqual(Location.Schema, location)
}

const overrideArb = <Fields extends Schema.Struct.Fields>(
  fields: Fields
): fc.Arbitrary<Schema.Schema.Type<Schema.Struct<Fields>>> => Arbitrary.make(Schema.Struct(fields))

const decodeLocation = Schema.decodeUnknownSync(Location.Schema)

describe('FhirR4Location', () => {
  test('encode-decode round-trip with shell location', () => {
    roundTrip(sampleLocation)
  })

  test('decodes the minimal wire form — only resourceType is required', () => {
    expect(decodeLocation({ resourceType: 'Location' })).toSchemaEqual(Location.Schema, {
      ...sampleLocation,
      id: null,
    })
  })

  test('decodes a pharmacy store with its position and opening hours', () => {
    expect(
      decodeLocation({
        resourceType: 'Location',
        status: 'active',
        name: 'Rexall #4821',
        mode: 'instance',
        address: { line: ['100 King St W'], city: 'Toronto', postalCode: 'M5X 1A9' },
        position: { longitude: -79.3817, latitude: 43.6486 },
        hoursOfOperation: [
          { daysOfWeek: ['mon', 'tue'], openingTime: '09:00:00', closingTime: '21:00:00' },
          { daysOfWeek: ['sun'], allDay: true },
        ],
      })
    ).toSchemaEqual(Location.Schema, {
      ...sampleLocation,
      id: null,
      status: 'active',
      name: 'Rexall #4821',
      mode: 'instance',
      address: Schema.decodeUnknownSync(Address.Schema)({
        line: ['100 King St W'],
        city: 'Toronto',
        postalCode: 'M5X 1A9',
      }),
      position: Schema.decodeUnknownSync(LocationPosition.Schema)({
        longitude: -79.3817,
        latitude: 43.6486,
      }),
      hoursOfOperation: [
        Schema.decodeUnknownSync(LocationHoursOfOperation.Schema)({
          daysOfWeek: ['mon', 'tue'],
          openingTime: '09:00:00',
          closingTime: '21:00:00',
        }),
        Schema.decodeUnknownSync(LocationHoursOfOperation.Schema)({
          daysOfWeek: ['sun'],
          allDay: true,
        }),
      ],
    })
  })

  test.each([
    { reason: 'a status outside location-status', wire: { status: 'closed' } },
    { reason: 'a mode outside location-mode', wire: { mode: 'class' } },
    { reason: 'a position without its latitude', wire: { position: { longitude: -79.38 } } },
    {
      reason: 'a day outside days-of-week',
      wire: { hoursOfOperation: [{ daysOfWeek: ['monday'] }] },
    },
    {
      reason: 'an opening time that is not an R4 time',
      wire: { hoursOfOperation: [{ openingTime: '9am' }] },
    },
  ])('rejects $reason', ({ wire }) => {
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(Location.Schema)({ resourceType: 'Location', ...wire })
      )
    ).toBe(true)
  })

  test('property: identifier[] round-trips', () => {
    fc.assert(
      fc.property(
        overrideArb({
          identifier: Schema.Array(IdentifierAndReference.IdentifierSchema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
        }),
        (override) => roundTrip({ ...sampleLocation, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: naming fields round-trip (name / alias[] / description / availabilityExceptions)', () => {
    fc.assert(
      fc.property(
        overrideArb({
          name: Schema.NullOr(FhirString.Schema),
          alias: Schema.Array(FhirString.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 })),
          description: Schema.NullOr(FhirString.Schema),
          availabilityExceptions: Schema.NullOr(FhirString.Schema),
        }),
        (override) => roundTrip({ ...sampleLocation, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: coded fields round-trip (status / operationalStatus / mode / type[] / physicalType)', () => {
    fc.assert(
      fc.property(
        overrideArb({
          status: Schema.NullOr(Location.StatusSchema),
          operationalStatus: Schema.NullOr(Coding.Schema),
          mode: Schema.NullOr(Location.ModeSchema),
          type: Schema.Array(CodeableConcept.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
          physicalType: Schema.NullOr(CodeableConcept.Schema),
        }),
        (override) => roundTrip({ ...sampleLocation, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: contact details round-trip (telecom[] / address)', () => {
    fc.assert(
      fc.property(
        overrideArb({
          telecom: Schema.Array(ContactPoint.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
          address: Schema.NullOr(Address.Schema),
        }),
        (override) => roundTrip({ ...sampleLocation, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: references round-trip (managingOrganization / partOf / endpoint[])', () => {
    fc.assert(
      fc.property(
        overrideArb({
          managingOrganization: Schema.NullOr(IdentifierAndReference.ReferenceSchema),
          partOf: Schema.NullOr(IdentifierAndReference.ReferenceSchema),
          endpoint: Schema.Array(IdentifierAndReference.ReferenceSchema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
        }),
        (override) => roundTrip({ ...sampleLocation, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: position and hoursOfOperation backbones round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          position: Schema.NullOr(LocationPosition.Schema),
          hoursOfOperation: Schema.Array(LocationHoursOfOperation.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
        }),
        (override) => roundTrip({ ...sampleLocation, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: shell primitives round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          language: Schema.NullOr(Code),
          implicitRules: Schema.NullOr(Schema.URL),
          meta: Schema.NullOr(Meta.Schema),
        }),
        (override) => roundTrip({ ...sampleLocation, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
