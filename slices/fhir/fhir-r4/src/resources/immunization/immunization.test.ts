import { AnnotateArrayWithArbitrary } from '@wildflowerhealthio/kitchen-sink/schema'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, DateTime, Schema } from 'effect'
import * as fc from 'fast-check'
import { describe, expect, test } from 'vite-plus/test'

import {
  atLeastTwoPopulatedSlots,
  atMostOnePopulatedSlot,
  expectChoiceElementGuardFailure,
} from '../../data-types/base/choice-element-passthrough-fields.test-helpers.ts'
import { Code } from '../../data-types/base/code.ts'
import * as FhirString from '../../data-types/base/fhir-string.ts'
import { DateSchema } from '../../data-types/base/primitives.ts'
import {
  Annotation,
  CodeableConcept,
  IdentifierAndReference,
  Meta,
  Quantity,
} from '../../data-types/index.ts'
import {
  Immunization,
  ImmunizationEducation,
  ImmunizationPerformer,
  ImmunizationProtocolApplied,
  ImmunizationReaction,
} from './index.ts'
import { SearchParams } from './search-params.ts'

// ---------------------------------------------------------------------------
// Decomposed wire-format proof (see observation.test.ts): each property
// generates one field group from the component schema the struct embeds,
// spreads it over a fixed shell, and round-trips the WHOLE Immunization.
// ---------------------------------------------------------------------------

const sampleImmunization: typeof Immunization.Schema.Type = {
  resourceType: 'Immunization',
  id: 'imm-1',
  implicitRules: null,
  language: null,
  meta: null,
  contained: [],
  extension: [],
  modifierExtension: [],
  text: null,
  identifier: [],
  status: 'completed',
  statusReason: null,
  vaccineCode: { id: null, extension: [], coding: [], text: 'Influenza vaccine' },
  patient: {
    id: null,
    extension: [],
    reference: 'Patient/p-1',
    type: null,
    identifier: null,
    display: null,
  },
  encounter: null,
  occurrenceDateTime: null,
  occurrenceString: null,
  recorded: null,
  primarySource: null,
  reportOrigin: null,
  location: null,
  manufacturer: null,
  lotNumber: null,
  expirationDate: null,
  site: null,
  route: null,
  doseQuantity: null,
  performer: [],
  note: [],
  reasonCode: [],
  reasonReference: [],
  isSubpotent: null,
  subpotentReason: [],
  education: [],
  programEligibility: [],
  fundingSource: null,
  reaction: [],
  protocolApplied: [],
}

const sampleProtocolApplied: typeof ImmunizationProtocolApplied.Schema.Type = {
  id: null,
  extension: [],
  modifierExtension: [],
  series: null,
  authority: null,
  targetDisease: [],
  doseNumberPositiveInt: null,
  doseNumberString: null,
  seriesDosesPositiveInt: null,
  seriesDosesString: null,
}

/** The shell immunization carrying the single applied protocol `protocolApplied`. */
const withProtocolApplied = (
  protocolApplied: typeof ImmunizationProtocolApplied.Schema.Type
): typeof Immunization.Schema.Type => ({
  ...sampleImmunization,
  protocolApplied: [protocolApplied],
})

const roundTrip = (resource: typeof Immunization.Schema.Type): void => {
  const fhir = Schema.encodeSync(Immunization.Schema)(resource)
  const decoded = Schema.decodeSync(Immunization.Schema)(fhir)
  expect(decoded).toSchemaEqual(Immunization.Schema, resource)
}

const overrideArb = <Fields extends Schema.Struct.Fields>(
  fields: Fields
): fc.Arbitrary<Schema.Schema.Type<Schema.Struct<Fields>>> => Arbitrary.make(Schema.Struct(fields))

const referenceArray = Schema.Array(IdentifierAndReference.ReferenceSchema).pipe(
  AnnotateArrayWithArbitrary({ maxLength: 2 })
)

const codeableConceptArray = Schema.Array(CodeableConcept.Schema).pipe(
  AnnotateArrayWithArbitrary({ maxLength: 2 })
)

describe('FhirR4Immunization', () => {
  test('decodes a minimal wire immunization, defaulting every absent field', () => {
    // Arrange — only the 1..1 elements the schema requires: FHIR marks
    // occurrence[x] 1..1 too, but no required choice element is required here
    // (Client Capabilities Reference, "Required choice elements are not required")
    const wire = {
      resourceType: 'Immunization',
      id: 'imm-1',
      status: 'completed',
      vaccineCode: { text: 'Influenza vaccine' },
      patient: { reference: 'Patient/p-1' },
    }

    // Act
    const decoded = Schema.decodeUnknownSync(Immunization.Schema)(wire)

    // Assert
    expect(decoded).toSchemaEqual(Immunization.Schema, sampleImmunization)
  })

  test('decodes a full pharmacy flu shot and re-encodes every field it set', () => {
    // Arrange — one dose given at a pharmacy counter, with a reaction reported later
    const wire = {
      resourceType: 'Immunization',
      id: 'flu-2026',
      identifier: [{ system: 'http://example.com/immunizations', value: 'i-1' }],
      status: 'completed',
      vaccineCode: {
        coding: [{ system: 'http://hl7.org/fhir/sid/cvx', code: '158' }],
        text: 'Influenza, injectable, quadrivalent',
      },
      patient: { reference: 'Patient/p-1' },
      encounter: { reference: 'Encounter/e-1' },
      occurrenceDateTime: '2026-10-14T15:30:00.000Z',
      recorded: '2026-10-14T15:45:00.000Z',
      primarySource: true,
      reportOrigin: { text: 'pharmacy record' },
      location: { reference: 'Location/pharmacy-1' },
      manufacturer: { reference: 'Organization/maker-1' },
      lotNumber: 'AB1234',
      expirationDate: '2027-06-30',
      site: { text: 'left deltoid' },
      route: { text: 'intramuscular' },
      doseQuantity: { value: 0.5, unit: 'mL', system: 'http://unitsofmeasure.org', code: 'mL' },
      performer: [
        { function: { text: 'administering' }, actor: { reference: 'Practitioner/pharm-1' } },
      ],
      note: [{ text: 'no immediate reaction' }],
      reasonCode: [{ text: 'seasonal influenza prevention' }],
      reasonReference: [{ reference: 'Condition/c-1' }],
      isSubpotent: false,
      subpotentReason: [{ text: 'partial dose' }],
      education: [
        {
          documentType: '253088698300028811170411',
          reference: 'https://www.cdc.gov/vaccines/hcp/vis/vis-statements/flu.html',
          publicationDate: '2023-08-06T00:00:00.000Z',
          presentationDate: '2026-10-14T15:25:00.000Z',
        },
      ],
      programEligibility: [{ text: 'publicly funded' }],
      fundingSource: { text: 'public' },
      reaction: [
        {
          date: '2026-10-15T09:00:00.000Z',
          detail: { reference: 'Observation/sore-arm' },
          reported: true,
        },
      ],
      protocolApplied: [
        {
          series: 'Seasonal influenza 2026-27',
          authority: { reference: 'Organization/public-health' },
          targetDisease: [{ text: 'Influenza' }],
          doseNumberPositiveInt: 1,
          seriesDosesPositiveInt: 1,
        },
      ],
    }

    // Act
    const decoded = Schema.decodeUnknownSync(Immunization.Schema)(wire)

    // Assert
    expect(decoded.patient.reference).toBe('Patient/p-1')
    expect(decoded.occurrenceDateTime && DateTime.formatIso(decoded.occurrenceDateTime)).toBe(
      '2026-10-14T15:30:00.000Z'
    )
    expect(decoded.performer[0]?.actor.reference).toBe('Practitioner/pharm-1')
    expect(decoded.reaction[0]?.detail?.reference).toBe('Observation/sore-arm')
    expect(decoded.protocolApplied[0]?.doseNumberPositiveInt).toBe(1)
    // Encode also emits the defaulted fields, so compare only what the wire set
    expect(Schema.encodeSync(Immunization.Schema)(decoded)).toMatchObject(wire)
  })

  test('encode-decode round-trip with shell immunization', () => {
    roundTrip(sampleImmunization)
  })

  test('encode-decode round-trip with a shell protocolApplied', () => {
    roundTrip(withProtocolApplied(sampleProtocolApplied))
  })

  test.each(['status', 'vaccineCode', 'patient', 'resourceType'] as const)(
    'rejects an immunization with no %s — the spec marks it 1..1',
    (field) => {
      const { [field]: _dropped, ...without } = Schema.encodeSync(Immunization.Schema)(
        sampleImmunization
      )
      expect(Schema.decodeUnknownEither(Immunization.Schema)(without)._tag).toBe('Left')
    }
  )

  test.each([
    // `active` is a request status, not an immunization status
    { field: 'status', value: 'active' },
    { field: 'resourceType', value: 'Procedure' },
  ])('rejects $field=$value', ({ field, value }) => {
    const wire = Schema.encodeSync(Immunization.Schema)(sampleImmunization)
    expect(Schema.decodeUnknownEither(Immunization.Schema)({ ...wire, [field]: value })._tag).toBe(
      'Left'
    )
  })

  test('rejects a performer entry without its 1..1 actor', () => {
    expect(
      Schema.decodeUnknownEither(Immunization.Schema)({
        ...Schema.encodeSync(Immunization.Schema)(sampleImmunization),
        performer: [{ function: { text: 'administering' } }],
      })._tag
    ).toBe('Left')
  })

  // `expirationDate` is a FHIR `date`: it keeps the wire string, so a written
  // Immunization carries the expiry at the precision it was read.
  describe('expirationDate', () => {
    const wireImmunization = Schema.encodeSync(Immunization.Schema)(sampleImmunization)

    test.each(['2027-06-30', '2027-06', '2027'])(
      '%s survives decode → encode unchanged',
      (expirationDate) => {
        const decoded = Schema.decodeUnknownSync(Immunization.Schema)({
          ...wireImmunization,
          expirationDate,
        })
        expect(Schema.encodeSync(Immunization.Schema)(decoded).expirationDate).toBe(expirationDate)
      }
    )

    test.each(['2027-6-30', '2027-06-30T00:00:00.000Z'])(
      'rejects a malformed %s on decode',
      (expirationDate) => {
        expect(
          Schema.decodeUnknownEither(Immunization.Schema)({ ...wireImmunization, expirationDate })
            ._tag
        ).toBe('Left')
      }
    )
  })

  test('occurrenceDateTime re-encodes as a UTC instant, not the wire literal', () => {
    // Arrange — a date-only vaccination date, which re-encodes as midnight UTC
    const wire = {
      ...Schema.encodeSync(Immunization.Schema)(sampleImmunization),
      occurrenceDateTime: '2021-05-03',
    }

    // Act
    const reEncoded = Schema.encodeSync(Immunization.Schema)(
      Schema.decodeUnknownSync(Immunization.Schema)(wire)
    )

    // Assert
    expect(reEncoded.occurrenceDateTime).toBe('2021-05-03T00:00:00.000Z')
  })

  test('property: status round-trips', () => {
    fc.assert(
      fc.property(overrideArb({ status: Immunization.StatusSchema }), (override) =>
        roundTrip({ ...sampleImmunization, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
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
        (override) => roundTrip({ ...sampleImmunization, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: reference fields round-trip', () => {
    const nullableReference = Schema.NullOr(IdentifierAndReference.ReferenceSchema)
    fc.assert(
      fc.property(
        overrideArb({
          patient: IdentifierAndReference.ReferenceSchema,
          encounter: nullableReference,
          location: nullableReference,
          manufacturer: nullableReference,
          reasonReference: referenceArray,
        }),
        (override) => roundTrip({ ...sampleImmunization, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: CodeableConcept fields round-trip', () => {
    const nullableCodeableConcept = Schema.NullOr(CodeableConcept.Schema)
    fc.assert(
      fc.property(
        overrideArb({
          statusReason: nullableCodeableConcept,
          vaccineCode: CodeableConcept.Schema,
          reportOrigin: nullableCodeableConcept,
          site: nullableCodeableConcept,
          route: nullableCodeableConcept,
          fundingSource: nullableCodeableConcept,
          reasonCode: codeableConceptArray,
          subpotentReason: codeableConceptArray,
          programEligibility: codeableConceptArray,
        }),
        (override) => roundTrip({ ...sampleImmunization, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: performer[], education[], reaction[] and note[] round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          performer: Schema.Array(ImmunizationPerformer.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
          education: Schema.Array(ImmunizationEducation.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
          reaction: Schema.Array(ImmunizationReaction.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
          note: Schema.Array(Annotation.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 })),
        }),
        (override) => roundTrip({ ...sampleImmunization, ...override })
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  test('property: protocolApplied[] round-trips', () => {
    fc.assert(
      fc.property(
        overrideArb({
          protocolApplied: Schema.Array(ImmunizationProtocolApplied.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
        }),
        (override) => roundTrip({ ...sampleImmunization, ...override })
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  test('property: shell primitives round-trip', () => {
    const nullableDateTime = Schema.NullOr(Schema.DateTimeUtc)
    const nullableBoolean = Schema.NullOr(Schema.Boolean)
    fc.assert(
      fc.property(
        overrideArb({
          recorded: nullableDateTime,
          primarySource: nullableBoolean,
          isSubpotent: nullableBoolean,
          lotNumber: Schema.NullOr(FhirString.Schema),
          expirationDate: Schema.NullOr(DateSchema),
          doseQuantity: Schema.NullOr(Quantity.Schema),
          language: Schema.NullOr(Code),
          implicitRules: Schema.NullOr(Schema.URL),
          meta: Schema.NullOr(Meta.Schema),
        }),
        (override) => roundTrip({ ...sampleImmunization, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: occurrence[x] choice field round-trips', () => {
    fc.assert(
      fc.property(
        atMostOnePopulatedSlot({
          occurrenceDateTime: Schema.NullOr(Schema.DateTimeUtc),
          occurrenceString: Schema.NullOr(FhirString.Schema),
        }),
        (override) => roundTrip({ ...sampleImmunization, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  describe('protocolApplied', () => {
    test('property: series, authority and targetDisease round-trip', () => {
      fc.assert(
        fc.property(
          overrideArb({
            series: Schema.NullOr(FhirString.Schema),
            authority: Schema.NullOr(IdentifierAndReference.ReferenceSchema),
            targetDisease: codeableConceptArray,
          }),
          (override) => roundTrip(withProtocolApplied({ ...sampleProtocolApplied, ...override }))
        ),
        { numRuns: numRunsFor({ base: 100 }) }
      )
    })

    test('property: doseNumber[x] choice field round-trips', () => {
      fc.assert(
        fc.property(
          atMostOnePopulatedSlot({
            doseNumberPositiveInt: Schema.NullOr(Schema.Int),
            doseNumberString: Schema.NullOr(FhirString.Schema),
          }),
          (override) => roundTrip(withProtocolApplied({ ...sampleProtocolApplied, ...override }))
        ),
        { numRuns: numRunsFor({ base: 100 }) }
      )
    })

    test('property: seriesDoses[x] choice field round-trips', () => {
      fc.assert(
        fc.property(
          atMostOnePopulatedSlot({
            seriesDosesPositiveInt: Schema.NullOr(Schema.Int),
            seriesDosesString: Schema.NullOr(FhirString.Schema),
          }),
          (override) => roundTrip(withProtocolApplied({ ...sampleProtocolApplied, ...override }))
        ),
        { numRuns: numRunsFor({ base: 100 }) }
      )
    })
  })

  describe('occurrence[x] at-most-one guard', () => {
    const slots = atLeastTwoPopulatedSlots({
      occurrenceDateTime: Schema.DateTimeUtc,
      occurrenceString: FhirString.Schema,
    })

    test('property: rejects decoding a wire immunization populating both slots', () => {
      fc.assert(
        fc.property(slots, (populated) => {
          // Arrange — each slot's wire JSON, merged onto the shell's
          const wire = {
            ...Schema.encodeSync(Immunization.Schema)(sampleImmunization),
            ...Object.fromEntries(
              populated.map(([key, value]) => [key, wireImmunizationSlot(key, value)])
            ),
          }

          // Act
          const result = Schema.decodeUnknownEither(Immunization.Schema)(wire)

          // Assert
          expectChoiceElementGuardFailure(result, 'occurrence', populated)
        }),
        { numRuns: numRunsFor({ base: 50 }) }
      )
    })

    test('property: rejects encoding an immunization populating both slots', () => {
      fc.assert(
        fc.property(slots, (populated) => {
          // Act
          const result = Schema.encodeEither(Immunization.Schema)({
            ...sampleImmunization,
            ...Object.fromEntries(populated),
          })

          // Assert
          expectChoiceElementGuardFailure(result, 'occurrence', populated)
        }),
        { numRuns: numRunsFor({ base: 50 }) }
      )
    })
  })

  describe.each([
    {
      prefix: 'doseNumber',
      slots: atLeastTwoPopulatedSlots({
        doseNumberPositiveInt: Schema.Int,
        doseNumberString: FhirString.Schema,
      }),
    },
    {
      prefix: 'seriesDoses',
      slots: atLeastTwoPopulatedSlots({
        seriesDosesPositiveInt: Schema.Int,
        seriesDosesString: FhirString.Schema,
      }),
    },
  ])('protocolApplied.$prefix[x] at-most-one guard', ({ prefix, slots }) => {
    test('property: rejects decoding a wire immunization populating both slots', () => {
      fc.assert(
        fc.property(slots, (populated) => {
          // Arrange — each slot's wire JSON, merged onto the shell protocol's
          const wireProtocolApplied = {
            ...Schema.encodeSync(ImmunizationProtocolApplied.Schema)(sampleProtocolApplied),
            ...Object.fromEntries(
              populated.map(([key, value]) => [key, wireProtocolAppliedSlot(key, value)])
            ),
          }

          // Act
          const result = Schema.decodeUnknownEither(Immunization.Schema)({
            ...Schema.encodeSync(Immunization.Schema)(sampleImmunization),
            protocolApplied: [wireProtocolApplied],
          })

          // Assert
          expectChoiceElementGuardFailure(result, prefix, populated)
        }),
        { numRuns: numRunsFor({ base: 50 }) }
      )
    })

    test('property: rejects encoding an immunization populating both slots', () => {
      fc.assert(
        fc.property(slots, (populated) => {
          // Act
          const result = Schema.encodeEither(Immunization.Schema)(
            withProtocolApplied({ ...sampleProtocolApplied, ...Object.fromEntries(populated) })
          )

          // Assert
          expectChoiceElementGuardFailure(result, prefix, populated)
        }),
        { numRuns: numRunsFor({ base: 50 }) }
      )
    })
  })
})

describe('ImmunizationSearchParams', () => {
  test('carries every declared parameter through the wire unchanged', () => {
    // Arrange
    const query = {
      _count: '20',
      _cursor: 'opaque-server-token',
      _id: 'flu-2026',
      identifier: 'http://example.com/immunizations|i-1',
      status: 'completed',
      patient: 'p-1',
      date: 'ge2026-09-01',
      'vaccine-code': 'http://hl7.org/fhir/sid/cvx|158',
      'target-disease': 'http://snomed.info/sct|6142004',
      'lot-number': 'AB1234',
    }

    // Act
    const reEncoded = Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))

    // Assert
    expect(reEncoded).toEqual(query)
  })

  test.each([
    { reason: 'a status outside the Immunization value set', query: { status: 'active' } },
    { reason: 'a _count above the 1000 page ceiling', query: { _count: '1001' } },
    { reason: 'a date with an unknown prefix', query: { date: 'xx2026' } },
  ])('rejects $reason', ({ query }) => {
    expect(Schema.decodeUnknownEither(SearchParams)(query)._tag).toBe('Left')
  })
})

// Helpers

// The wire JSON of one top-level choice slot, encoded through the whole
// immunization.
const wireImmunizationSlot = (key: string, value: unknown): unknown => {
  const encoded: Readonly<Record<string, unknown>> = {
    ...Schema.encodeSync(Immunization.Schema)({ ...sampleImmunization, [key]: value }),
  }
  return encoded[key]
}

// The wire JSON of one `Immunization.protocolApplied` choice slot, encoded
// through the whole applied protocol.
const wireProtocolAppliedSlot = (key: string, value: unknown): unknown => {
  const encoded: Readonly<Record<string, unknown>> = {
    ...Schema.encodeSync(ImmunizationProtocolApplied.Schema)({
      ...sampleProtocolApplied,
      [key]: value,
    }),
  }
  return encoded[key]
}
