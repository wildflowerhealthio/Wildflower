import { AnnotateArrayWithArbitrary } from '@wildflowerhealthio/kitchen-sink/schema'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, Schema, FastCheck as fc } from 'effect'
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
  Dosage,
  IdentifierAndReference,
  Meta,
  Period,
} from '../../data-types/index.ts'
import * as MedicationStatement from './medication-statement.ts'

// ---------------------------------------------------------------------------
// Decomposed wire-format proof (see observation.test.ts): each property
// generates one field group from the component schema the struct embeds,
// spreads it over a fixed shell, and round-trips the WHOLE MedicationStatement.
// ---------------------------------------------------------------------------

const sampleMedicationStatement: typeof MedicationStatement.Schema.Type = {
  resourceType: 'MedicationStatement',
  id: 'medstat-1',
  implicitRules: null,
  language: null,
  meta: null,
  contained: [],
  extension: [],
  modifierExtension: [],
  text: null,
  identifier: [],
  basedOn: [],
  partOf: [],
  status: 'active',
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
  effectiveDateTime: null,
  effectivePeriod: null,
  dateAsserted: null,
  informationSource: null,
  derivedFrom: [],
  reasonCode: [],
  reasonReference: [],
  note: [],
  dosage: [],
}

const roundTrip = (resource: typeof MedicationStatement.Schema.Type): void => {
  const fhir = Schema.encodeSync(MedicationStatement.Schema)(resource)
  const decoded = Schema.decodeSync(MedicationStatement.Schema)(fhir)
  expect(decoded).toSchemaEqual(MedicationStatement.Schema, resource)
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

describe('FhirR4MedicationStatement', () => {
  test('decodes a minimal wire statement, defaulting every absent field', () => {
    // Arrange — `status` and `subject`, the 1..1 elements this schema requires
    const wire = {
      resourceType: 'MedicationStatement',
      id: 'medstat-1',
      status: 'active',
      subject: { reference: 'Patient/p-1' },
    }

    // Act
    const decoded = Schema.decodeUnknownSync(MedicationStatement.Schema)(wire)

    // Assert — no `medication[x]` slot either: the spec's 1..1 is not enforced
    expect(decoded).toSchemaEqual(MedicationStatement.Schema, sampleMedicationStatement)
  })

  test('decodes a self-reported supplement and re-encodes every field it set', () => {
    // Arrange — an over-the-counter supplement the patient says they take daily
    const wire = {
      resourceType: 'MedicationStatement',
      id: 'vitamin-d',
      identifier: [{ system: 'http://example.com/statements', value: 's-1' }],
      basedOn: [{ reference: 'CarePlan/cp-1' }],
      partOf: [{ reference: 'Procedure/proc-1' }],
      status: 'active',
      statusReason: [{ text: 'started this winter' }],
      category: {
        coding: [
          {
            system: 'http://terminology.hl7.org/CodeSystem/medication-statement-category',
            code: 'patientspecified',
          },
        ],
      },
      medicationCodeableConcept: { text: 'Vitamin D3 1000 IU' },
      subject: { reference: 'Patient/p-1' },
      context: { reference: 'Encounter/e-1' },
      effectivePeriod: { start: '2026-11-01T00:00:00.000Z' },
      dateAsserted: '2026-12-01T15:00:00.000Z',
      informationSource: { reference: 'Patient/p-1' },
      derivedFrom: [{ reference: 'Observation/o-1' }],
      reasonCode: [{ text: 'low vitamin D' }],
      reasonReference: [{ reference: 'Condition/c-1' }],
      note: [{ text: 'takes it with breakfast' }],
      dosage: [{ text: 'one capsule daily' }],
    }

    // Act
    const decoded = Schema.decodeUnknownSync(MedicationStatement.Schema)(wire)

    // Assert — encode also emits the defaulted fields, so compare only what the wire set
    expect(decoded.informationSource?.reference).toBe('Patient/p-1')
    expect(decoded.dosage[0]?.text).toBe('one capsule daily')
    expect(Schema.encodeSync(MedicationStatement.Schema)(decoded)).toMatchObject(wire)
  })

  test('encode-decode round-trip with shell statement', () => {
    roundTrip(sampleMedicationStatement)
  })

  test.each(['status', 'subject', 'resourceType'] as const)(
    'rejects a statement with no %s — the spec marks it 1..1',
    (field) => {
      const { [field]: _dropped, ...without } = Schema.encodeSync(MedicationStatement.Schema)(
        sampleMedicationStatement
      )
      expect(Schema.decodeUnknownEither(MedicationStatement.Schema)(without)._tag).toBe('Left')
    }
  )

  test.each([
    // `draft` is a request status, not a statement status
    { field: 'status', value: 'draft' },
    { field: 'resourceType', value: 'MedicationRequest' },
  ])('rejects $field=$value', ({ field, value }) => {
    const wire = Schema.encodeSync(MedicationStatement.Schema)(sampleMedicationStatement)
    expect(
      Schema.decodeUnknownEither(MedicationStatement.Schema)({ ...wire, [field]: value })._tag
    ).toBe('Left')
  })

  test('property: status round-trips', () => {
    fc.assert(
      fc.property(overrideArb({ status: MedicationStatement.StatusSchema }), (override) =>
        roundTrip({ ...sampleMedicationStatement, ...override })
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
        (override) => roundTrip({ ...sampleMedicationStatement, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: reference-array fields round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          basedOn: referenceArray,
          partOf: referenceArray,
          derivedFrom: referenceArray,
          reasonReference: referenceArray,
        }),
        (override) => roundTrip({ ...sampleMedicationStatement, ...override })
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
          informationSource: nullableReference,
        }),
        (override) => roundTrip({ ...sampleMedicationStatement, ...override })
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
        (override) => roundTrip({ ...sampleMedicationStatement, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: note[] and dosage[] round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          note: Schema.Array(Annotation.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 })),
          dosage: Schema.Array(Dosage.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 })),
        }),
        (override) => roundTrip({ ...sampleMedicationStatement, ...override })
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  test('property: shell primitives round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          dateAsserted: Schema.NullOr(DateTimeSchema),
          language: Schema.NullOr(Code),
          implicitRules: Schema.NullOr(Schema.URL),
          meta: Schema.NullOr(Meta.Schema),
        }),
        (override) => roundTrip({ ...sampleMedicationStatement, ...override })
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
        (override) => roundTrip({ ...sampleMedicationStatement, ...override })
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
        (override) => roundTrip({ ...sampleMedicationStatement, ...override })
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
    test('property: rejects decoding a wire statement populating both slots', () => {
      fc.assert(
        fc.property(slots, (populated) => {
          // Arrange — each slot's wire JSON, merged onto the shell's
          const wire = {
            ...Schema.encodeSync(MedicationStatement.Schema)(sampleMedicationStatement),
            ...Object.fromEntries(
              populated.map(([key, value]) => [key, wireMedicationStatementSlot(key, value)])
            ),
          }

          // Act
          const result = Schema.decodeUnknownEither(MedicationStatement.Schema)(wire)

          // Assert
          expectChoiceElementGuardFailure(result, prefix, populated)
        }),
        { numRuns: numRunsFor({ base: 50 }) }
      )
    })

    test('property: rejects encoding a statement populating both slots', () => {
      fc.assert(
        fc.property(slots, (populated) => {
          // Arrange
          const statement = { ...sampleMedicationStatement, ...Object.fromEntries(populated) }

          // Act
          const result = Schema.encodeEither(MedicationStatement.Schema)(statement)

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
// statement.
const wireMedicationStatementSlot = (key: string, value: unknown): unknown => {
  const encoded: Readonly<Record<string, unknown>> = {
    ...Schema.encodeSync(MedicationStatement.Schema)({
      ...sampleMedicationStatement,
      [key]: value,
    }),
  }
  return encoded[key]
}
