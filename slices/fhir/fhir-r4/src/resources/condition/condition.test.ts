import { AnnotateArrayWithArbitrary } from '@wildflowerhealthio/kitchen-sink/schema'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, DateTime, Schema, FastCheck as fc } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import {
  atLeastTwoPopulatedSlots,
  atMostOnePopulatedSlot,
  expectChoiceElementGuardFailure,
} from '../../data-types/base/choice-element-passthrough-fields.test-helpers.ts'
import { Code } from '../../data-types/base/code.ts'
import * as FhirString from '../../data-types/base/fhir-string.ts'
import { DateTimeSchema } from '../../data-types/base/primitives.ts'
import {
  Age,
  Annotation,
  CodeableConcept,
  IdentifierAndReference,
  Meta,
  Period,
  Range,
} from '../../data-types/index.ts'
import * as ConditionEvidence from './condition-evidence.ts'
import * as ConditionStage from './condition-stage.ts'
import * as Condition from './condition.ts'
import { SearchParams } from './search-params.ts'

// ---------------------------------------------------------------------------
// Decomposed wire-format proof (see observation.test.ts): each property
// generates one field group from the component schema the struct embeds,
// spreads it over a fixed shell, and round-trips the WHOLE Condition.
// ---------------------------------------------------------------------------

const sampleCondition: typeof Condition.Schema.Type = {
  resourceType: 'Condition',
  id: 'cond-1',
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
  category: [],
  severity: null,
  code: null,
  bodySite: [],
  subject: {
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
  abatementDateTime: null,
  abatementAge: null,
  abatementPeriod: null,
  abatementRange: null,
  abatementString: null,
  recordedDate: null,
  recorder: null,
  asserter: null,
  stage: [],
  evidence: [],
  note: [],
}

const roundTrip = (resource: typeof Condition.Schema.Type): void => {
  const fhir = Schema.encodeSync(Condition.Schema)(resource)
  const decoded = Schema.decodeSync(Condition.Schema)(fhir)
  expect(decoded).toSchemaEqual(Condition.Schema, resource)
}

const overrideArb = <Fields extends Schema.Struct.Fields>(
  fields: Fields
): fc.Arbitrary<Schema.Schema.Type<Schema.Struct<Fields>>> => Arbitrary.make(Schema.Struct(fields))

const codeableConceptArray = Schema.Array(CodeableConcept.Schema).pipe(
  AnnotateArrayWithArbitrary({ maxLength: 2 })
)

/** The wire `CodeableConcept` of one `condition-clinical` code. */
const clinicalStatusOf = (code: string): unknown => ({
  coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code }],
})

/** The wire `CodeableConcept` of one `condition-ver-status` code. */
const verificationStatusOf = (code: string): unknown => ({
  coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-ver-status', code }],
})

describe('FhirR4Condition', () => {
  test('decodes a minimal wire condition, defaulting every absent field', () => {
    // Arrange — only the 1..1 elements
    const wire = {
      resourceType: 'Condition',
      id: 'cond-1',
      subject: { reference: 'Patient/p-1' },
    }

    // Act
    const decoded = Schema.decodeUnknownSync(Condition.Schema)(wire)

    // Assert
    expect(decoded).toSchemaEqual(Condition.Schema, sampleCondition)
  })

  test('decodes a full problem-list condition and re-encodes every field it set', () => {
    // Arrange — one resolved problem-list entry, staged, with its evidence
    const wire = {
      resourceType: 'Condition',
      id: 'asthma-1',
      identifier: [{ system: 'http://example.com/problems', value: 'pr-1' }],
      clinicalStatus: clinicalStatusOf('resolved'),
      verificationStatus: verificationStatusOf('confirmed'),
      category: [
        {
          coding: [
            {
              system: 'http://terminology.hl7.org/CodeSystem/condition-category',
              code: 'problem-list-item',
            },
          ],
        },
      ],
      severity: { text: 'moderate' },
      code: { coding: [{ system: 'http://snomed.info/sct', code: '195967001' }] },
      bodySite: [{ text: 'lungs' }],
      subject: { reference: 'Patient/p-1' },
      encounter: { reference: 'Encounter/e-1' },
      onsetString: 'childhood',
      abatementDateTime: '2020-05-01T00:00:00.000Z',
      recordedDate: '2015-03-02T14:00:00.000Z',
      recorder: { reference: 'Practitioner/dr-1' },
      asserter: { reference: 'Patient/p-1' },
      stage: [
        {
          summary: { text: 'mild intermittent' },
          assessment: [{ reference: 'Observation/spirometry-1' }],
          type: { text: 'clinical' },
        },
      ],
      evidence: [{ code: [{ text: 'wheeze' }], detail: [{ reference: 'Observation/o-1' }] }],
      note: [{ text: 'no attacks since 2019' }],
    }

    // Act
    const decoded = Schema.decodeUnknownSync(Condition.Schema)(wire)

    // Assert
    expect(decoded.stage[0]?.assessment[0]?.reference).toBe('Observation/spirometry-1')
    expect(decoded.evidence[0]?.detail[0]?.reference).toBe('Observation/o-1')
    expect(decoded.note[0]?.text).toBe('no attacks since 2019')
    expect(decoded.recordedDate).toEqual(DateTime.unsafeMake('2015-03-02T14:00:00.000Z'))
    // Encode also emits the defaulted fields, so compare only what the wire set
    expect(Schema.encodeSync(Condition.Schema)(decoded)).toMatchObject(wire)
  })

  test('encode-decode round-trip with shell condition', () => {
    roundTrip(sampleCondition)
  })

  test.each(['subject', 'resourceType'] as const)(
    'rejects a condition with no %s — the spec marks it 1..1',
    (field) => {
      const { [field]: _dropped, ...without } = Schema.encodeSync(Condition.Schema)(sampleCondition)
      expect(Schema.decodeUnknownEither(Condition.Schema)(without)._tag).toBe('Left')
    }
  )

  test('rejects resourceType=Procedure', () => {
    const wire = Schema.encodeSync(Condition.Schema)(sampleCondition)
    expect(
      Schema.decodeUnknownEither(Condition.Schema)({ ...wire, resourceType: 'Procedure' })._tag
    ).toBe('Left')
  })

  // The required bindings and con-1..con-5 are documented as unenforced in
  // the Client Capabilities Reference; each case here breaks one of them.
  test.each([
    {
      rule: 'the condition-clinical binding',
      fields: { clinicalStatus: clinicalStatusOf('cured') },
    },
    {
      rule: 'the condition-ver-status binding',
      fields: { verificationStatus: verificationStatusOf('suspected') },
    },
    { rule: 'con-1', fields: { stage: [{}] } },
    { rule: 'con-2', fields: { evidence: [{}] } },
    {
      rule: 'con-3',
      fields: {
        category: [
          {
            coding: [
              {
                system: 'http://terminology.hl7.org/CodeSystem/condition-category',
                code: 'problem-list-item',
              },
            ],
          },
        ],
      },
    },
    {
      rule: 'con-4',
      fields: { clinicalStatus: clinicalStatusOf('active'), abatementString: 'in 2020' },
    },
    {
      rule: 'con-5',
      fields: {
        clinicalStatus: clinicalStatusOf('active'),
        verificationStatus: verificationStatusOf('entered-in-error'),
      },
    },
  ])('decodes a condition breaking $rule, which is not enforced', ({ fields }) => {
    // Arrange
    const wire = { ...Schema.encodeSync(Condition.Schema)(sampleCondition), ...fields }

    // Act
    const result = Schema.decodeUnknownEither(Condition.Schema)(wire)

    // Assert
    expect(result._tag).toBe('Right')
  })

  test.each(['onsetAge', 'abatementAge'] as const)('%s decodes the wire Age', (field) => {
    // Arrange
    const wire = {
      ...Schema.encodeSync(Condition.Schema)(sampleCondition),
      [field]: { value: 12, unit: 'a', system: 'http://unitsofmeasure.org', code: 'a' },
    }

    // Act
    const decoded = Schema.decodeUnknownSync(Condition.Schema)(wire)

    // Assert
    expect(decoded[field]).toEqual({
      id: null,
      extension: [],
      value: 12,
      comparator: null,
      unit: 'a',
      system: 'http://unitsofmeasure.org',
      code: 'a',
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
        (override) => roundTrip({ ...sampleCondition, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: references round-trip', () => {
    const nullableReference = Schema.NullOr(IdentifierAndReference.ReferenceSchema)
    fc.assert(
      fc.property(
        overrideArb({
          subject: IdentifierAndReference.ReferenceSchema,
          encounter: nullableReference,
          recorder: nullableReference,
          asserter: nullableReference,
        }),
        (override) => roundTrip({ ...sampleCondition, ...override })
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
          category: codeableConceptArray,
          severity: nullableCodeableConcept,
          code: nullableCodeableConcept,
          bodySite: codeableConceptArray,
        }),
        (override) => roundTrip({ ...sampleCondition, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: stage[], evidence[] and note[] round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          stage: Schema.Array(ConditionStage.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
          evidence: Schema.Array(ConditionEvidence.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
          note: Schema.Array(Annotation.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 })),
        }),
        (override) => roundTrip({ ...sampleCondition, ...override })
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  test('property: shell primitives round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          recordedDate: Schema.NullOr(DateTimeSchema),
          language: Schema.NullOr(Code),
          implicitRules: Schema.NullOr(Schema.URL),
          meta: Schema.NullOr(Meta.Schema),
        }),
        (override) => roundTrip({ ...sampleCondition, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: onset[x] choice field round-trips', () => {
    fc.assert(
      fc.property(
        atMostOnePopulatedSlot({
          onsetDateTime: Schema.NullOr(DateTimeSchema),
          onsetAge: Schema.NullOr(Age.Schema),
          onsetPeriod: Schema.NullOr(Period.Schema),
          onsetRange: Schema.NullOr(Range.Schema),
          onsetString: Schema.NullOr(FhirString.Schema),
        }),
        (override) => roundTrip({ ...sampleCondition, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: abatement[x] choice field round-trips', () => {
    fc.assert(
      fc.property(
        atMostOnePopulatedSlot({
          abatementDateTime: Schema.NullOr(DateTimeSchema),
          abatementAge: Schema.NullOr(Age.Schema),
          abatementPeriod: Schema.NullOr(Period.Schema),
          abatementRange: Schema.NullOr(Range.Schema),
          abatementString: Schema.NullOr(FhirString.Schema),
        }),
        (override) => roundTrip({ ...sampleCondition, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  describe.each([
    {
      prefix: 'onset',
      slots: atLeastTwoPopulatedSlots({
        onsetDateTime: DateTimeSchema,
        onsetAge: Age.Schema,
        onsetPeriod: Period.Schema,
        onsetRange: Range.Schema,
        onsetString: FhirString.Schema,
      }),
    },
    {
      prefix: 'abatement',
      slots: atLeastTwoPopulatedSlots({
        abatementDateTime: DateTimeSchema,
        abatementAge: Age.Schema,
        abatementPeriod: Period.Schema,
        abatementRange: Range.Schema,
        abatementString: FhirString.Schema,
      }),
    },
  ])('$prefix[x] at-most-one guard', ({ prefix, slots }) => {
    test('property: rejects decoding a wire condition populating two or more slots', () => {
      fc.assert(
        fc.property(slots, (populated) => {
          // Arrange — each slot's wire JSON, merged onto the shell's
          const wire = {
            ...Schema.encodeSync(Condition.Schema)(sampleCondition),
            ...Object.fromEntries(
              populated.map(([key, value]) => [key, wireConditionSlot(key, value)])
            ),
          }

          // Act
          const result = Schema.decodeUnknownEither(Condition.Schema)(wire)

          // Assert
          expectChoiceElementGuardFailure(result, prefix, populated)
        }),
        { numRuns: numRunsFor({ base: 50 }) }
      )
    })

    test('property: rejects encoding a condition populating two or more slots', () => {
      fc.assert(
        fc.property(slots, (populated) => {
          // Arrange
          const condition = { ...sampleCondition, ...Object.fromEntries(populated) }

          // Act
          const result = Schema.encodeEither(Condition.Schema)(condition)

          // Assert
          expectChoiceElementGuardFailure(result, prefix, populated)
        }),
        { numRuns: numRunsFor({ base: 50 }) }
      )
    })
  })
})

describe('ConditionSearchParams', () => {
  test('carries every declared parameter through the wire unchanged', () => {
    // Arrange
    const query = {
      _count: '20',
      _cursor: 'opaque-server-token',
      _id: 'asthma-1',
      identifier: 'http://example.com/problems|pr-1',
      'clinical-status': 'active',
      'verification-status': 'http://terminology.hl7.org/CodeSystem/condition-ver-status|confirmed',
      category: 'problem-list-item,encounter-diagnosis',
      code: 'http://snomed.info/sct|195967001',
      subject: 'Patient/p-1',
      patient: 'p-1',
      'onset-date': 'ge2010-01-01',
    }

    // Act
    const reEncoded = Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))

    // Assert
    expect(reEncoded).toEqual(query)
  })

  test.each([
    { reason: 'a _count above the 1000 page ceiling', query: { _count: '1001' } },
    { reason: 'an onset-date with an unknown prefix', query: { 'onset-date': 'xx2026' } },
  ])('rejects $reason', ({ query }) => {
    expect(Schema.decodeUnknownEither(SearchParams)(query)._tag).toBe('Left')
  })
})

// Helpers

// The wire JSON of one top-level choice slot, encoded through the whole
// condition.
const wireConditionSlot = (key: string, value: unknown): unknown => {
  const encoded: Readonly<Record<string, unknown>> = {
    ...Schema.encodeSync(Condition.Schema)({ ...sampleCondition, [key]: value }),
  }
  return encoded[key]
}
