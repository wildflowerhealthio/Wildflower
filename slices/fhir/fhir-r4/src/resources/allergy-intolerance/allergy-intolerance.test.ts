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
import {
  Age,
  Annotation,
  Code,
  CodeableConcept,
  FhirString,
  IdentifierAndReference,
  Meta,
  Period,
  Range,
} from '../../data-types/index.ts'
import * as AllergyIntoleranceReaction from './allergy-intolerance-reaction.ts'
import * as AllergyIntolerance from './allergy-intolerance.ts'
import { SearchParams } from './search-params.ts'

// ---------------------------------------------------------------------------
// Decomposed wire-format proof (see observation.test.ts): each property
// generates one field group from the component schema the struct embeds,
// spreads it over a fixed shell, and round-trips the WHOLE AllergyIntolerance.
// ---------------------------------------------------------------------------

const sampleAllergyIntolerance: typeof AllergyIntolerance.Schema.Type = {
  resourceType: 'AllergyIntolerance',
  id: 'allergy-1',
  implicitRules: null,
  language: null,
  meta: null,
  contained: [],
  extension: [],
  modifierExtension: [],
  text: null,
  identifier: [],
  clinicalStatus: null,
  verificationStatus: null,
  type: null,
  category: [],
  criticality: null,
  code: null,
  patient: {
    id: null,
    extension: [],
    reference: 'Patient/p-1',
    type: null,
    identifier: null,
    display: null,
  },
  encounter: null,
  onsetDateTime: null,
  onsetAge: null,
  onsetPeriod: null,
  onsetRange: null,
  onsetString: null,
  recordedDate: null,
  recorder: null,
  asserter: null,
  lastOccurrence: null,
  note: [],
  reaction: [],
}

const roundTrip = (resource: typeof AllergyIntolerance.Schema.Type): void => {
  const fhir = Schema.encodeSync(AllergyIntolerance.Schema)(resource)
  const decoded = Schema.decodeSync(AllergyIntolerance.Schema)(fhir)
  expect(decoded).toSchemaEqual(AllergyIntolerance.Schema, resource)
}

const overrideArb = <Fields extends Schema.Struct.Fields>(
  fields: Fields
): fc.Arbitrary<Schema.Schema.Type<Schema.Struct<Fields>>> => Arbitrary.make(Schema.Struct(fields))

// The shell's wire JSON, for tests that set or drop one wire field.
const sampleWire = Schema.encodeSync(AllergyIntolerance.Schema)(sampleAllergyIntolerance)

describe('FhirR4AllergyIntolerance', () => {
  test('decodes a minimal wire allergy, defaulting every absent field', () => {
    // Arrange — only the 1..1 elements
    const wire = {
      resourceType: 'AllergyIntolerance',
      id: 'allergy-1',
      patient: { reference: 'Patient/p-1' },
    }

    // Act
    const decoded = Schema.decodeUnknownSync(AllergyIntolerance.Schema)(wire)

    // Assert
    expect(decoded).toSchemaEqual(AllergyIntolerance.Schema, sampleAllergyIntolerance)
  })

  test('decodes a full penicillin allergy and re-encodes every field it set', () => {
    // Arrange — a confirmed, high-criticality drug allergy with one reaction
    const wire = {
      resourceType: 'AllergyIntolerance',
      id: 'allergy-1',
      identifier: [{ system: 'http://example.com/allergies', value: 'a-1' }],
      clinicalStatus: {
        coding: [
          {
            system: 'http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical',
            code: 'active',
          },
        ],
      },
      verificationStatus: {
        coding: [
          {
            system: 'http://terminology.hl7.org/CodeSystem/allergyintolerance-verification',
            code: 'confirmed',
          },
        ],
      },
      type: 'allergy',
      category: ['medication'],
      criticality: 'high',
      code: {
        coding: [{ system: 'http://snomed.info/sct', code: '764146007' }],
        text: 'Penicillin',
      },
      patient: { reference: 'Patient/p-1' },
      encounter: { reference: 'Encounter/e-1' },
      onsetString: 'childhood',
      recordedDate: '2026-03-14T00:00:00.000Z',
      recorder: { reference: 'Practitioner/pr-1' },
      asserter: { reference: 'Patient/p-1' },
      lastOccurrence: '2025-11-02T14:30:00.000Z',
      note: [{ text: 'carries an epinephrine auto-injector' }],
      reaction: [
        {
          substance: { text: 'amoxicillin' },
          manifestation: [{ text: 'hives' }, { text: 'wheezing' }],
          description: 'within an hour of the first dose',
          onset: '2025-11-02T14:30:00.000Z',
          severity: 'severe',
          exposureRoute: { text: 'oral' },
          note: [{ text: 'treated in the emergency department' }],
        },
      ],
    }

    // Act
    const decoded = Schema.decodeUnknownSync(AllergyIntolerance.Schema)(wire)

    // Assert
    expect(decoded.patient.reference).toBe('Patient/p-1')
    expect(decoded.category).toEqual(['medication'])
    expect(decoded.reaction[0]?.manifestation.map((concept) => concept.text)).toEqual([
      'hives',
      'wheezing',
    ])
    expect(decoded.reaction[0]?.severity).toBe('severe')
    expect(decoded.recordedDate && DateTime.formatIso(decoded.recordedDate)).toBe(
      '2026-03-14T00:00:00.000Z'
    )
    // Encode also emits the defaulted fields, so compare only what the wire set
    expect(Schema.encodeSync(AllergyIntolerance.Schema)(decoded)).toMatchObject(wire)
  })

  test('encode-decode round-trip with shell allergy', () => {
    roundTrip(sampleAllergyIntolerance)
  })

  test.each(['patient', 'resourceType'] as const)(
    'rejects an allergy with no %s — the spec marks it 1..1',
    (field) => {
      const { [field]: _dropped, ...without } = sampleWire
      expect(Schema.decodeUnknownEither(AllergyIntolerance.Schema)(without)._tag).toBe('Left')
    }
  )

  test.each([
    { field: 'resourceType', value: 'Condition' },
    { field: 'type', value: 'sensitivity' },
    { field: 'category', value: ['drug'] },
    { field: 'criticality', value: 'severe' },
  ])('rejects $field=$value', ({ field, value }) => {
    expect(
      Schema.decodeUnknownEither(AllergyIntolerance.Schema)({ ...sampleWire, [field]: value })._tag
    ).toBe('Left')
  })

  test.each([
    { reason: 'no manifestation, which the spec marks 1..*', entry: { severity: 'mild' } },
    {
      reason: 'a severity outside the reaction value set',
      entry: { manifestation: [{ text: 'rash' }], severity: 'high' },
    },
  ])('rejects a reaction with $reason', ({ entry }) => {
    expect(
      Schema.decodeUnknownEither(AllergyIntolerance.Schema)({ ...sampleWire, reaction: [entry] })
        ._tag
    ).toBe('Left')
  })

  test.each([
    {
      reason: 'a text-only clinical status beside an entered-in-error verification (ait-2)',
      fields: {
        clinicalStatus: { text: 'active' },
        verificationStatus: {
          coding: [
            {
              system: 'http://terminology.hl7.org/CodeSystem/allergyintolerance-verification',
              code: 'entered-in-error',
            },
          ],
        },
      },
    },
    {
      reason: 'a reaction with an empty manifestation',
      fields: { reaction: [{ manifestation: [] }] },
    },
  ])('decodes $reason, which the spec forbids and the client does not enforce', ({ fields }) => {
    expect(
      Schema.decodeUnknownEither(AllergyIntolerance.Schema)({ ...sampleWire, ...fields })._tag
    ).toBe('Right')
  })

  test('onsetAge decodes the wire Age', () => {
    // Arrange
    const wire = {
      ...sampleWire,
      onsetAge: { value: 4, unit: 'a', system: 'http://unitsofmeasure.org', code: 'a' },
    }

    // Act
    const decoded = Schema.decodeUnknownSync(AllergyIntolerance.Schema)(wire)

    // Assert
    expect(decoded.onsetAge).toEqual({
      id: null,
      extension: [],
      value: 4,
      comparator: null,
      unit: 'a',
      system: 'http://unitsofmeasure.org',
      code: 'a',
    })
  })

  test('recordedDate, lastOccurrence and reaction.onset re-encode as UTC instants', () => {
    // Arrange — a date-only value, widened to midnight UTC, and an
    // offset-bearing one, folded into UTC
    const wire = {
      ...sampleWire,
      recordedDate: '2026-03-14',
      lastOccurrence: '2025-11-02T09:30:00-05:00',
      reaction: [{ manifestation: [{ text: 'rash' }], onset: '2025-11-02' }],
    }

    // Act
    const reEncoded = Schema.encodeSync(AllergyIntolerance.Schema)(
      Schema.decodeUnknownSync(AllergyIntolerance.Schema)(wire)
    )

    // Assert
    expect(reEncoded).toMatchObject({
      recordedDate: '2026-03-14T00:00:00.000Z',
      lastOccurrence: '2025-11-02T14:30:00.000Z',
      reaction: [{ onset: '2025-11-02T00:00:00.000Z' }],
    })
  })

  test('property: coded fields round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          type: Schema.NullOr(AllergyIntolerance.TypeSchema),
          category: Schema.Array(AllergyIntolerance.CategorySchema),
          criticality: Schema.NullOr(AllergyIntolerance.CriticalitySchema),
        }),
        (override) => roundTrip({ ...sampleAllergyIntolerance, ...override })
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
        (override) => roundTrip({ ...sampleAllergyIntolerance, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: references round-trip', () => {
    const nullableReference = Schema.NullOr(IdentifierAndReference.ReferenceSchema)
    fc.assert(
      fc.property(
        overrideArb({
          patient: IdentifierAndReference.ReferenceSchema,
          encounter: nullableReference,
          recorder: nullableReference,
          asserter: nullableReference,
        }),
        (override) => roundTrip({ ...sampleAllergyIntolerance, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: CodeableConcept fields round-trip', () => {
    const nullableCodeableConcept = Schema.NullOr(CodeableConcept.Schema)
    fc.assert(
      fc.property(
        overrideArb({
          clinicalStatus: nullableCodeableConcept,
          verificationStatus: nullableCodeableConcept,
          code: nullableCodeableConcept,
        }),
        (override) => roundTrip({ ...sampleAllergyIntolerance, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: reaction[] and note[] round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          reaction: Schema.Array(AllergyIntoleranceReaction.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
          note: Schema.Array(Annotation.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 })),
        }),
        (override) => roundTrip({ ...sampleAllergyIntolerance, ...override })
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  test('property: shell primitives round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          recordedDate: Schema.NullOr(Schema.DateTimeUtc),
          lastOccurrence: Schema.NullOr(Schema.DateTimeUtc),
          language: Schema.NullOr(Code),
          implicitRules: Schema.NullOr(Schema.URL),
          meta: Schema.NullOr(Meta.Schema),
        }),
        (override) => roundTrip({ ...sampleAllergyIntolerance, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: onset[x] choice field round-trips', () => {
    fc.assert(
      fc.property(
        atMostOnePopulatedSlot({
          onsetDateTime: Schema.NullOr(Schema.DateTimeUtc),
          onsetAge: Schema.NullOr(Age.Schema),
          onsetPeriod: Schema.NullOr(Period.Schema),
          onsetRange: Schema.NullOr(Range.Schema),
          onsetString: Schema.NullOr(FhirString.Schema),
        }),
        (override) => roundTrip({ ...sampleAllergyIntolerance, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  describe.each([
    {
      prefix: 'onset',
      slots: atLeastTwoPopulatedSlots({
        onsetDateTime: Schema.DateTimeUtc,
        onsetAge: Age.Schema,
        onsetPeriod: Period.Schema,
        onsetRange: Range.Schema,
        onsetString: FhirString.Schema,
      }),
    },
  ])('$prefix[x] at-most-one guard', ({ prefix, slots }) => {
    test('property: rejects decoding a wire allergy populating two or more slots', () => {
      fc.assert(
        fc.property(slots, (populated) => {
          // Arrange — each slot's wire JSON, merged onto the shell's
          const wire = {
            ...sampleWire,
            ...Object.fromEntries(
              populated.map(([key, value]) => [key, wireAllergyIntoleranceSlot(key, value)])
            ),
          }

          // Act
          const result = Schema.decodeUnknownEither(AllergyIntolerance.Schema)(wire)

          // Assert
          expectChoiceElementGuardFailure(result, prefix, populated)
        }),
        { numRuns: numRunsFor({ base: 50 }) }
      )
    })

    test('property: rejects encoding an allergy populating two or more slots', () => {
      fc.assert(
        fc.property(slots, (populated) => {
          // Arrange
          const allergyIntolerance = {
            ...sampleAllergyIntolerance,
            ...Object.fromEntries(populated),
          }

          // Act
          const result = Schema.encodeEither(AllergyIntolerance.Schema)(allergyIntolerance)

          // Assert
          expectChoiceElementGuardFailure(result, prefix, populated)
        }),
        { numRuns: numRunsFor({ base: 50 }) }
      )
    })
  })
})

describe('AllergyIntoleranceSearchParams', () => {
  test('carries every declared parameter through the wire unchanged', () => {
    // Arrange
    const query = {
      _count: '20',
      _cursor: 'opaque-server-token',
      _id: 'allergy-1',
      identifier: 'http://example.com/allergies|a-1',
      patient: 'p-1',
      'clinical-status': 'active',
      'verification-status': 'confirmed',
      category: 'medication',
      code: 'http://snomed.info/sct|764146007',
      criticality: 'high',
      date: 'ge2026-01-01',
    }

    // Act
    const reEncoded = Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))

    // Assert
    expect(reEncoded).toEqual(query)
  })

  test('passes a comma-joined token value through as written, for the server to OR', () => {
    // Arrange
    const query = {
      'clinical-status': 'active,inactive',
      code: 'http://snomed.info/sct|764146007,http://snomed.info/sct|91936005',
    }

    // Act
    const reEncoded = Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))

    // Assert
    expect(reEncoded).toEqual(query)
  })

  test.each([
    { reason: 'a comma-joined category', query: { category: 'food,medication' } },
    { reason: 'a category outside the value set', query: { category: 'drug' } },
    { reason: 'a criticality outside the value set', query: { criticality: 'severe' } },
    { reason: 'a _count above the 1000 page ceiling', query: { _count: '1001' } },
    { reason: 'a date with an unknown prefix', query: { date: 'xx2026' } },
  ])('rejects $reason', ({ query }) => {
    expect(Schema.decodeUnknownEither(SearchParams)(query)._tag).toBe('Left')
  })
})

// Helpers

// The wire JSON of one top-level choice slot, encoded through the whole
// allergy.
const wireAllergyIntoleranceSlot = (key: string, value: unknown): unknown => {
  const encoded: Readonly<Record<string, unknown>> = {
    ...Schema.encodeSync(AllergyIntolerance.Schema)({ ...sampleAllergyIntolerance, [key]: value }),
  }
  return encoded[key]
}
