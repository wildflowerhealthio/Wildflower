import { AnnotateArrayWithArbitrary } from '@wildflowerhealthio/kitchen-sink/schema'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, DateTime, FastCheck as fc, Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import {
  atLeastTwoPopulatedSlots,
  atMostOnePopulatedSlot,
  expectChoiceElementGuardFailure,
} from '../../data-types/base/choice-element-passthrough-fields.test-helpers.ts'
import { Code } from '../../data-types/base/code.ts'
import { DateTimeSchema } from '../../data-types/base/primitives.ts'
import {
  Annotation,
  CodeableConcept,
  IdentifierAndReference,
  Meta,
  Period,
} from '../../data-types/index.ts'
import * as MedicationAdministrationDosage from './medication-administration-dosage.ts'
import * as MedicationAdministrationPerformer from './medication-administration-performer.ts'
import * as MedicationAdministration from './medication-administration.ts'

// ---------------------------------------------------------------------------
// Decomposed wire-format proof (see observation.test.ts): each property
// generates one field group from the component schema the struct embeds,
// spreads it over a fixed shell, and round-trips the WHOLE
// MedicationAdministration.
// ---------------------------------------------------------------------------

const sampleAdministration: typeof MedicationAdministration.Schema.Type = {
  resourceType: 'MedicationAdministration',
  id: 'medadmin-1',
  implicitRules: null,
  language: null,
  meta: null,
  contained: [],
  extension: [],
  modifierExtension: [],
  text: null,
  identifier: [],
  instantiates: [],
  partOf: [],
  status: 'completed',
  statusReason: [],
  category: null,
  medicationCodeableConcept: null,
  medicationReference: null,
  subject: {
    id: null,
    extension: [],
    reference: 'Patient/p-1',
    type: null,
    identifier: null,
    display: null,
  },
  context: null,
  supportingInformation: [],
  effectiveDateTime: null,
  effectivePeriod: null,
  performer: [],
  reasonCode: [],
  reasonReference: [],
  request: null,
  device: [],
  note: [],
  dosage: null,
  eventHistory: [],
}

const roundTrip = (administration: typeof MedicationAdministration.Schema.Type): void => {
  const fhir = Schema.encodeSync(MedicationAdministration.Schema)(administration)
  const decoded = Schema.decodeSync(MedicationAdministration.Schema)(fhir)
  expect(decoded).toSchemaEqual(MedicationAdministration.Schema, administration)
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

const wireShell = Schema.encodeSync(MedicationAdministration.Schema)(sampleAdministration)

describe('FhirR4MedicationAdministration', () => {
  test('decodes a minimal wire administration, defaulting every absent field', () => {
    // Arrange — `status` and `subject`, the 1..1 elements that are not choices
    const wire = {
      resourceType: 'MedicationAdministration',
      id: 'medadmin-1',
      status: 'completed',
      subject: { reference: 'Patient/p-1' },
    }

    // Act
    const decoded = Schema.decodeUnknownSync(MedicationAdministration.Schema)(wire)

    // Assert — the 1..1 `medication[x]` and `effective[x]` are absent and still decode
    expect(decoded).toSchemaEqual(MedicationAdministration.Schema, sampleAdministration)
  })

  test('decodes a full taken-dose log entry and re-encodes every field it set', () => {
    // Arrange — one tablet taken against a prescription, as an adherence log records it
    const wire = {
      resourceType: 'MedicationAdministration',
      id: 'dose-2026-12-09-am',
      identifier: [{ system: 'http://example.com/doses', value: 'd-1' }],
      instantiates: ['http://example.com/protocols/morning-dose'],
      partOf: [{ reference: 'Procedure/pr-1' }],
      status: 'completed',
      statusReason: [{ text: 'taken late' }],
      category: { text: 'community' },
      medicationCodeableConcept: {
        coding: [{ system: 'http://www.nlm.nih.gov/research/umls/rxnorm', code: '197361' }],
        text: 'Amlodipine 5 MG Oral Tablet',
      },
      subject: { reference: 'Patient/p-1' },
      context: { reference: 'EpisodeOfCare/eoc-1' },
      supportingInformation: [{ reference: 'Observation/bp-1' }],
      effectiveDateTime: '2026-12-09T13:05:00.000Z',
      performer: [{ function: { text: 'self' }, actor: { reference: 'Patient/p-1' } }],
      reasonCode: [{ text: 'hypertension' }],
      reasonReference: [{ reference: 'Condition/htn' }],
      request: { reference: 'MedicationRequest/mr-1' },
      device: [{ reference: 'Device/pill-box' }],
      note: [{ text: 'with breakfast' }],
      dosage: {
        text: 'one tablet by mouth',
        site: { text: 'mouth' },
        route: { text: 'oral' },
        method: { text: 'swallow' },
        dose: { value: 1, unit: 'tablet' },
      },
      eventHistory: [{ reference: 'Provenance/prov-1' }],
    }

    // Act
    const decoded = Schema.decodeUnknownSync(MedicationAdministration.Schema)(wire)

    // Assert
    expect(decoded.request?.reference).toBe('MedicationRequest/mr-1')
    expect(decoded.performer[0]?.actor.reference).toBe('Patient/p-1')
    expect(decoded.dosage?.dose?.value).toBe(1)
    expect(decoded.effectiveDateTime).toEqual(DateTime.unsafeMake('2026-12-09T13:05:00.000Z'))
    // Encode also emits the defaulted fields, so compare only what the wire set
    expect(Schema.encodeSync(MedicationAdministration.Schema)(decoded)).toMatchObject(wire)
  })

  test('encode-decode round-trip with shell administration', () => {
    roundTrip(sampleAdministration)
  })

  test.each(['status', 'subject', 'resourceType'] as const)(
    'rejects an administration with no %s — the spec marks it 1..1',
    (field) => {
      const { [field]: _dropped, ...without } = wireShell
      expect(Schema.decodeUnknownEither(MedicationAdministration.Schema)(without)._tag).toBe('Left')
    }
  )

  test.each([
    // `active` is a request status, not an administration status
    { field: 'status', value: 'active' },
    { field: 'resourceType', value: 'MedicationStatement' },
  ])('rejects $field=$value', ({ field, value }) => {
    expect(
      Schema.decodeUnknownEither(MedicationAdministration.Schema)({ ...wireShell, [field]: value })
        ._tag
    ).toBe('Left')
  })

  test('rejects a performer entry without its 1..1 actor', () => {
    expect(
      Schema.decodeUnknownEither(MedicationAdministration.Schema)({
        ...wireShell,
        performer: [{ function: { text: 'self' } }],
      })._tag
    ).toBe('Left')
  })

  describe('dosage', () => {
    test('a rate given as a SimpleQuantity is `rateQuantity` on the wire, both ways', () => {
      // Arrange — an infusion: no dose, a rate in mL/h
      const dosage = {
        route: { text: 'intravenous' },
        rateQuantity: {
          value: 50,
          unit: 'mL/h',
          system: 'http://unitsofmeasure.org',
          code: 'mL/h',
        },
      }

      // Act
      const decoded = Schema.decodeUnknownSync(MedicationAdministration.Schema)({
        ...wireShell,
        dosage,
      })

      // Assert
      expect(decoded.dosage?.rateQuantity?.value).toBe(50)
      // Encode also emits the defaulted fields, so compare only what the wire set
      expect(Schema.encodeSync(MedicationAdministration.Schema)(decoded).dosage).toMatchObject(
        dosage
      )
    })

    test('decodes a dosage with neither a dose nor a rate — mad-1 is not enforced', () => {
      // Act
      const decoded = Schema.decodeUnknownSync(MedicationAdministration.Schema)({
        ...wireShell,
        dosage: { text: 'as directed' },
      })

      // Assert
      expect(decoded.dosage).toMatchObject({
        text: 'as directed',
        dose: null,
        rateRatio: null,
        rateQuantity: null,
      })
    })

    test('decodes a dosage populating both rate slots — rate[x] is not guarded', () => {
      // Arrange
      const dosage = {
        rateRatio: { numerator: { value: 1 }, denominator: { value: 1 } },
        rateQuantity: { value: 50 },
      }

      // Act
      const decoded = Schema.decodeUnknownSync(MedicationAdministration.Schema)({
        ...wireShell,
        dosage,
      })

      // Assert — both slots survive the decode and re-encode
      expect(Schema.encodeSync(MedicationAdministration.Schema)(decoded).dosage).toMatchObject(
        dosage
      )
    })
  })

  test('property: status round-trips', () => {
    fc.assert(
      fc.property(overrideArb({ status: MedicationAdministration.StatusSchema }), (override) =>
        roundTrip({ ...sampleAdministration, ...override })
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
        (override) => roundTrip({ ...sampleAdministration, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: reference-array fields round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          partOf: referenceArray,
          supportingInformation: referenceArray,
          reasonReference: referenceArray,
          device: referenceArray,
          eventHistory: referenceArray,
        }),
        (override) => roundTrip({ ...sampleAdministration, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: single references round-trip', () => {
    const nullableReference = Schema.NullOr(IdentifierAndReference.ReferenceSchema)
    fc.assert(
      fc.property(
        overrideArb({
          subject: IdentifierAndReference.ReferenceSchema,
          context: nullableReference,
          request: nullableReference,
        }),
        (override) => roundTrip({ ...sampleAdministration, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: CodeableConcept fields round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          statusReason: codeableConceptArray,
          category: Schema.NullOr(CodeableConcept.Schema),
          reasonCode: codeableConceptArray,
        }),
        (override) => roundTrip({ ...sampleAdministration, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: performer[], dosage and note[] round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          performer: Schema.Array(MedicationAdministrationPerformer.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
          dosage: Schema.NullOr(MedicationAdministrationDosage.Schema),
          note: Schema.Array(Annotation.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 })),
        }),
        (override) => roundTrip({ ...sampleAdministration, ...override })
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  test('property: shell primitives round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          instantiates: Schema.Array(Schema.String),
          language: Schema.NullOr(Code),
          implicitRules: Schema.NullOr(Schema.URL),
          meta: Schema.NullOr(Meta.Schema),
        }),
        (override) => roundTrip({ ...sampleAdministration, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: medication[x] choice field round-trips', () => {
    fc.assert(
      fc.property(
        atMostOnePopulatedSlot({
          medicationCodeableConcept: Schema.NullOr(CodeableConcept.Schema),
          medicationReference: Schema.NullOr(IdentifierAndReference.ReferenceSchema),
        }),
        (override) => roundTrip({ ...sampleAdministration, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: effective[x] choice field round-trips', () => {
    fc.assert(
      fc.property(
        atMostOnePopulatedSlot({
          effectiveDateTime: Schema.NullOr(DateTimeSchema),
          effectivePeriod: Schema.NullOr(Period.Schema),
        }),
        (override) => roundTrip({ ...sampleAdministration, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  describe.each([
    {
      prefix: 'medication',
      slots: atLeastTwoPopulatedSlots({
        medicationCodeableConcept: CodeableConcept.Schema,
        medicationReference: IdentifierAndReference.ReferenceSchema,
      }),
    },
    {
      prefix: 'effective',
      slots: atLeastTwoPopulatedSlots({
        effectiveDateTime: DateTimeSchema,
        effectivePeriod: Period.Schema,
      }),
    },
  ])('$prefix[x] at-most-one guard', ({ prefix, slots }) => {
    test('property: rejects decoding a wire administration populating two or more slots', () => {
      fc.assert(
        fc.property(slots, (populated) => {
          // Arrange — each slot's wire JSON, merged onto the shell's
          const wire = {
            ...wireShell,
            ...Object.fromEntries(
              populated.map(([key, value]) => [key, wireAdministrationSlot(key, value)])
            ),
          }

          // Act
          const result = Schema.decodeUnknownEither(MedicationAdministration.Schema)(wire)

          // Assert
          expectChoiceElementGuardFailure(result, prefix, populated)
        }),
        { numRuns: numRunsFor({ base: 50 }) }
      )
    })

    test('property: rejects encoding an administration populating two or more slots', () => {
      fc.assert(
        fc.property(slots, (populated) => {
          // Arrange
          const administration = { ...sampleAdministration, ...Object.fromEntries(populated) }

          // Act
          const result = Schema.encodeEither(MedicationAdministration.Schema)(administration)

          // Assert
          expectChoiceElementGuardFailure(result, prefix, populated)
        }),
        { numRuns: numRunsFor({ base: 50 }) }
      )
    })
  })
})

// Helpers

// The wire JSON of one top-level choice slot, encoded through the whole
// administration.
const wireAdministrationSlot = (key: string, value: unknown): unknown => {
  const encoded: Readonly<Record<string, unknown>> = {
    ...Schema.encodeSync(MedicationAdministration.Schema)({
      ...sampleAdministration,
      [key]: value,
    }),
  }
  return encoded[key]
}
