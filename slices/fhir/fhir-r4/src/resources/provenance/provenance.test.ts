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
import { DateTimeSchema } from '../../data-types/base/primitives.ts'
import { CodeableConcept, IdentifierAndReference, Meta, Period } from '../../data-types/index.ts'
import * as ResourceReferences from '../resource-references.ts'
import * as ProvenanceAgent from './provenance-agent.ts'
import * as ProvenanceEntity from './provenance-entity.ts'
import * as Provenance from './provenance.ts'

// ---------------------------------------------------------------------------
// Decomposed wire-format proof (see observation.test.ts): each property
// generates one field group from the component schema the struct embeds,
// spreads it over a fixed shell, and round-trips the WHOLE Provenance.
// ---------------------------------------------------------------------------

const patientReference: typeof IdentifierAndReference.ReferenceSchema.Type = {
  id: null,
  extension: [],
  reference: 'Patient/p-1',
  type: null,
  identifier: null,
  display: null,
}

const sampleProvenance: typeof Provenance.Schema.Type = {
  resourceType: 'Provenance',
  id: 'prov-1',
  implicitRules: null,
  language: null,
  meta: null,
  contained: [],
  extension: [],
  modifierExtension: [],
  text: null,
  target: [{ ...patientReference, reference: 'Observation/obs-1' }],
  occurredPeriod: null,
  occurredDateTime: null,
  recorded: DateTime.unsafeMake('2026-12-01T09:30:00.000Z'),
  policy: [],
  location: null,
  reason: [],
  activity: null,
  agent: [
    {
      id: null,
      extension: [],
      modifierExtension: [],
      type: null,
      role: [],
      who: patientReference,
      onBehalfOf: null,
    },
  ],
  entity: [],
  signature: [],
}

const roundTrip = (resource: typeof Provenance.Schema.Type): void => {
  const fhir = Schema.encodeSync(Provenance.Schema)(resource)
  const decoded = Schema.decodeSync(Provenance.Schema)(fhir)
  expect(decoded).toSchemaEqual(Provenance.Schema, resource)
}

const overrideArb = <Fields extends Schema.Struct.Fields>(
  fields: Fields
): fc.Arbitrary<Schema.Schema.Type<Schema.Struct<Fields>>> => Arbitrary.make(Schema.Struct(fields))

const referenceArray = Schema.Array(IdentifierAndReference.ReferenceSchema).pipe(
  AnnotateArrayWithArbitrary({ minLength: 1, maxLength: 2 })
)

const codeableConceptArray = Schema.Array(CodeableConcept.Schema).pipe(
  AnnotateArrayWithArbitrary({ maxLength: 2 })
)

describe('FhirR4Provenance', () => {
  test('decodes a minimal wire provenance, defaulting every absent field', () => {
    // Arrange — only the 1..1 and 1..* elements
    const wire = {
      resourceType: 'Provenance',
      id: 'prov-1',
      target: [{ reference: 'Observation/obs-1' }],
      recorded: '2026-12-01T09:30:00.000Z',
      agent: [{ who: { reference: 'Patient/p-1' } }],
    }

    // Act
    const decoded = Schema.decodeUnknownSync(Provenance.Schema)(wire)

    // Assert
    expect(decoded).toSchemaEqual(Provenance.Schema, sampleProvenance)
  })

  test('decodes a full import provenance and re-encodes every field it set', () => {
    // Arrange — records imported from a file by an importer, then edited by a reviewer
    const wire = {
      resourceType: 'Provenance',
      id: 'import-1',
      target: [{ reference: 'Observation/obs-1' }, { reference: 'DiagnosticReport/rep-1' }],
      occurredPeriod: { start: '2026-12-01T09:00:00.000Z', end: '2026-12-01T09:30:00.000Z' },
      recorded: '2026-12-01T09:30:00.000Z',
      policy: ['https://wildflowerhealth.io/policy/import'],
      location: { reference: 'Location/home' },
      reason: [{ text: 'patient record import' }],
      activity: {
        coding: [
          { system: 'http://terminology.hl7.org/CodeSystem/v3-DataOperation', code: 'CREATE' },
        ],
      },
      agent: [
        {
          type: { text: 'assembler' },
          role: [{ text: 'importer' }],
          who: { reference: 'Device/importer' },
          onBehalfOf: { reference: 'Patient/p-1' },
        },
        { type: { text: 'verifier' }, who: { reference: 'Patient/p-1' } },
      ],
      entity: [
        {
          role: 'source',
          what: { reference: 'DocumentReference/lab-report-pdf' },
          agent: [{ who: { reference: 'Organization/lab' } }],
        },
      ],
      signature: [
        {
          type: [{ system: 'urn:iso-astm:E1762-95:2013', code: '1.2.840.10065.1.12.1.1' }],
          when: '2026-12-01T09:30:00Z',
          who: { reference: 'Patient/p-1' },
        },
      ],
    }

    // Act
    const decoded = Schema.decodeUnknownSync(Provenance.Schema)(wire)

    // Assert
    expect(decoded.target.map((reference) => reference.reference)).toEqual([
      'Observation/obs-1',
      'DiagnosticReport/rep-1',
    ])
    expect(decoded.agent[0]?.who.reference).toBe('Device/importer')
    expect(decoded.entity[0]?.what.reference).toBe('DocumentReference/lab-report-pdf')
    expect(decoded.entity[0]?.agent[0]?.who.reference).toBe('Organization/lab')
    // Encode also emits the defaulted fields, so compare only what the wire set
    expect(Schema.encodeSync(Provenance.Schema)(decoded)).toMatchObject(wire)
  })

  test('encode-decode round-trip with shell provenance', () => {
    roundTrip(sampleProvenance)
  })

  test.each(['target', 'recorded', 'agent', 'resourceType'] as const)(
    'rejects a provenance with no %s — the spec marks it required',
    (field) => {
      const { [field]: _dropped, ...without } = Schema.encodeSync(Provenance.Schema)(
        sampleProvenance
      )
      expect(Schema.decodeUnknownEither(Provenance.Schema)(without)._tag).toBe('Left')
    }
  )

  test('rejects a recorded instant that is not a date-time', () => {
    const wire = Schema.encodeSync(Provenance.Schema)(sampleProvenance)
    expect(
      Schema.decodeUnknownEither(Provenance.Schema)({ ...wire, recorded: 'yesterday' })._tag
    ).toBe('Left')
  })

  test.each([
    { reason: 'an agent without who', field: 'agent', entry: { type: { text: 'author' } } },
    {
      reason: 'an entity without role',
      field: 'entity',
      entry: { what: { reference: 'Binary/b-1' } },
    },
    { reason: 'an entity without what', field: 'entity', entry: { role: 'source' } },
    {
      reason: 'an entity role outside the value set',
      field: 'entity',
      entry: { role: 'copy', what: { reference: 'Binary/b-1' } },
    },
    {
      reason: 'an entity agent without who',
      field: 'entity',
      entry: { role: 'source', what: { reference: 'Binary/b-1' }, agent: [{}] },
    },
  ])('rejects $reason', ({ field, entry }) => {
    expect(
      Schema.decodeUnknownEither(Provenance.Schema)({
        ...Schema.encodeSync(Provenance.Schema)(sampleProvenance),
        [field]: [entry],
      })._tag
    ).toBe('Left')
  })

  test.each(['target', 'agent'] as const)(
    'decodes an empty %s — the spec says 1..*, the client does not check the minimum',
    (field) => {
      // Arrange
      const wire = { ...Schema.encodeSync(Provenance.Schema)(sampleProvenance), [field]: [] }

      // Act
      const decoded = Schema.decodeUnknownSync(Provenance.Schema)(wire)

      // Assert
      expect(decoded).toSchemaEqual(Provenance.Schema, { ...sampleProvenance, [field]: [] })
    }
  )

  test('recorded re-encodes as a UTC instant, not the wire literal', () => {
    // Arrange — an offset-bearing instant
    const wire = {
      ...Schema.encodeSync(Provenance.Schema)(sampleProvenance),
      recorded: '2026-12-01T04:30:00-05:00',
    }

    // Act
    const reEncoded = Schema.encodeSync(Provenance.Schema)(
      Schema.decodeUnknownSync(Provenance.Schema)(wire)
    )

    // Assert
    expect(reEncoded.recorded).toBe('2026-12-01T09:30:00.000Z')
  })

  test('signature passes through as the wire JSON, unread', () => {
    // Arrange — a Signature the client does not model, with an element no schema here knows
    const signature = {
      type: [{ code: '1.2.840.10065.1.12.1.5' }],
      when: '2026-12-01T09:30:00Z',
      who: { reference: 'Patient/p-1' },
      data: 'c2lnbmVk',
      unmodelledElement: true,
    }
    const wire = {
      ...Schema.encodeSync(Provenance.Schema)(sampleProvenance),
      signature: [signature],
    }

    // Act
    const reEncoded = Schema.encodeSync(Provenance.Schema)(
      Schema.decodeUnknownSync(Provenance.Schema)(wire)
    )

    // Assert
    expect(reEncoded.signature).toEqual([signature])
  })

  test('the reference walk finds every typed reference, and none inside a signature', () => {
    // Arrange — a reference in each typed slot, and one in the unread signature
    const wire = {
      ...Schema.encodeSync(Provenance.Schema)(sampleProvenance),
      location: { reference: 'Location/home' },
      entity: [
        {
          role: 'source',
          what: { reference: 'DocumentReference/lab-report-pdf' },
          agent: [{ who: { reference: 'Organization/lab' } }],
        },
      ],
      signature: [{ who: { reference: 'Practitioner/signer' } }],
    }

    // Act
    const found = ResourceReferences.collect(Schema.decodeUnknownSync(Provenance.Schema)(wire))

    // Assert
    expect(found.map(({ path, reference }) => [path, reference.reference])).toEqual([
      ['target[0]', 'Observation/obs-1'],
      ['location', 'Location/home'],
      ['agent[0].who', 'Patient/p-1'],
      ['entity[0].what', 'DocumentReference/lab-report-pdf'],
      ['entity[0].agent[0].who', 'Organization/lab'],
    ])
  })

  test('property: target[] and single references round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          target: referenceArray,
          location: Schema.NullOr(IdentifierAndReference.ReferenceSchema),
        }),
        (override) => roundTrip({ ...sampleProvenance, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: recorded, policy[], reason[] and activity round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          recorded: Schema.DateTimeUtc,
          policy: Schema.Array(Schema.String),
          reason: codeableConceptArray,
          activity: Schema.NullOr(CodeableConcept.Schema),
        }),
        (override) => roundTrip({ ...sampleProvenance, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: agent[] and entity[] round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          agent: Schema.Array(ProvenanceAgent.Schema).pipe(
            AnnotateArrayWithArbitrary({ minLength: 1, maxLength: 2 })
          ),
          entity: Schema.Array(ProvenanceEntity.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
        }),
        (override) => roundTrip({ ...sampleProvenance, ...override })
      ),
      { numRuns: numRunsFor({ base: 50 }) }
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
        (override) => roundTrip({ ...sampleProvenance, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: occurred[x] choice field round-trips', () => {
    fc.assert(
      fc.property(
        atMostOnePopulatedSlot({
          occurredPeriod: Schema.NullOr(Period.Schema),
          occurredDateTime: Schema.NullOr(DateTimeSchema),
        }),
        (override) => roundTrip({ ...sampleProvenance, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  describe.each([
    {
      prefix: 'occurred',
      slots: atLeastTwoPopulatedSlots({
        occurredPeriod: Period.Schema,
        occurredDateTime: DateTimeSchema,
      }),
    },
  ])('$prefix[x] at-most-one guard', ({ prefix, slots }) => {
    test('property: rejects decoding a wire provenance populating both slots', () => {
      fc.assert(
        fc.property(slots, (populated) => {
          // Arrange — each slot's wire JSON, merged onto the shell's
          const wire = {
            ...Schema.encodeSync(Provenance.Schema)(sampleProvenance),
            ...Object.fromEntries(
              populated.map(([key, value]) => [key, wireProvenanceSlot(key, value)])
            ),
          }

          // Act
          const result = Schema.decodeUnknownEither(Provenance.Schema)(wire)

          // Assert
          expectChoiceElementGuardFailure(result, prefix, populated)
        }),
        { numRuns: numRunsFor({ base: 50 }) }
      )
    })

    test('property: rejects encoding a provenance populating both slots', () => {
      fc.assert(
        fc.property(slots, (populated) => {
          // Arrange
          const provenance = { ...sampleProvenance, ...Object.fromEntries(populated) }

          // Act
          const result = Schema.encodeEither(Provenance.Schema)(provenance)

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
// provenance.
const wireProvenanceSlot = (key: string, value: unknown): unknown => {
  const encoded: Readonly<Record<string, unknown>> = {
    ...Schema.encodeSync(Provenance.Schema)({ ...sampleProvenance, [key]: value }),
  }
  return encoded[key]
}
