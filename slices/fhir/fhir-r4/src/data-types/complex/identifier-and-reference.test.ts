import { pickField } from '@wildflowerhealthio/kitchen-sink/schema'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it, test } from 'vite-plus/test'

import {
  fragmentIdOf,
  fragmentReferenceTo,
  IdentifierSchema,
  identifierEquivalence,
  ReferenceSchema,
  referencedIdOf,
  referenceTo,
  isQualifiedIdentifier,
  QualifiedIdentifierSchema,
} from './identifier-and-reference.ts'

// ---------------------------------------------------------------------------
// Reference and Identifier are mutually recursive (Reference.identifier →
// Identifier.assigner → Reference). The `Identifier.assigner`
// arbitrary is already pinned to `null`, so the cycle terminates at depth 2,
// but every iteration still walks the full Reference + Identifier graph
// (each Identifier carries Period and CodeableConcept-with-Coding[]).
//
// We preserve the wire-format proof by decomposing into per-field properties:
// each iteration generates only that one field, drops it onto a fixed shell,
// and round-trips the whole record through the fhir-r4 schema.
// ---------------------------------------------------------------------------

const sampleReference: typeof ReferenceSchema.Type = {
  id: null,
  extension: [],
  display: null,
  identifier: null,
  reference: null,
  type: null,
}

const sampleIdentifier: typeof IdentifierSchema.Type = {
  id: null,
  extension: [],
  assigner: null,
  period: null,
  system: null,
  type: null,
  use: null,
  value: null,
}

const roundTripReference = (reference: typeof ReferenceSchema.Type): void => {
  const fhir = Schema.encodeSync(ReferenceSchema)(reference)
  const decoded = Schema.decodeSync(ReferenceSchema)(fhir)
  expect(decoded).toSchemaEqual(ReferenceSchema, reference)
}

const roundTripIdentifier = (identifier: typeof IdentifierSchema.Type): void => {
  const fhir = Schema.encodeSync(IdentifierSchema)(identifier)
  const decoded = Schema.decodeSync(IdentifierSchema)(fhir)
  expect(decoded).toSchemaEqual(IdentifierSchema, identifier)
}

const referenceFieldArb = <const K extends keyof typeof ReferenceSchema.Type>(
  field: K
): fc.Arbitrary<Pick<typeof ReferenceSchema.Type, K>> =>
  Arbitrary.make(pickField(ReferenceSchema, field))

const identifierFieldArb = <const K extends keyof typeof IdentifierSchema.Type>(
  field: K
): fc.Arbitrary<Pick<typeof IdentifierSchema.Type, K>> =>
  Arbitrary.make(pickField(IdentifierSchema, field))

describe('FhirR4Reference', () => {
  test('round-trips empty shell', () => {
    roundTripReference(sampleReference)
  })

  test('property: display field round-trips', () => {
    fc.assert(
      fc.property(referenceFieldArb('display'), (override) =>
        roundTripReference({ ...sampleReference, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: reference field round-trips', () => {
    fc.assert(
      fc.property(referenceFieldArb('reference'), (override) =>
        roundTripReference({ ...sampleReference, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: type field round-trips', () => {
    fc.assert(
      fc.property(referenceFieldArb('type'), (override) =>
        roundTripReference({ ...sampleReference, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: identifier field round-trips (Reference→Identifier cycle, depth 2)', () => {
    fc.assert(
      fc.property(referenceFieldArb('identifier'), (override) =>
        roundTripReference({ ...sampleReference, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('FhirR4Identifier', () => {
  test('round-trips empty shell', () => {
    roundTripIdentifier(sampleIdentifier)
  })

  test('property: system field round-trips', () => {
    fc.assert(
      fc.property(identifierFieldArb('system'), (override) =>
        roundTripIdentifier({ ...sampleIdentifier, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: value field round-trips', () => {
    fc.assert(
      fc.property(identifierFieldArb('value'), (override) =>
        roundTripIdentifier({ ...sampleIdentifier, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: use field round-trips', () => {
    fc.assert(
      fc.property(identifierFieldArb('use'), (override) =>
        roundTripIdentifier({ ...sampleIdentifier, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: period field round-trips', () => {
    fc.assert(
      fc.property(identifierFieldArb('period'), (override) =>
        roundTripIdentifier({ ...sampleIdentifier, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: type field round-trips (CodeableConcept)', () => {
    fc.assert(
      fc.property(identifierFieldArb('type'), (override) =>
        roundTripIdentifier({ ...sampleIdentifier, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: assigner field round-trips (capped to null at the arbitrary level)', () => {
    fc.assert(
      fc.property(identifierFieldArb('assigner'), (override) =>
        roundTripIdentifier({ ...sampleIdentifier, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('fragmentIdOf', () => {
  it('should read the contained id out of a #id reference', () => {
    // Act
    const id = fragmentIdOf('#med-1')

    // Assert
    expect(id).toEqual(Option.some('med-1'))
  })

  it('should read back every id fragmentReferenceTo writes', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), (id) => {
        // Act
        const readBack = fragmentIdOf(fragmentReferenceTo(id))

        // Assert
        expect(readBack).toEqual(Option.some(id))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should never read a reference to something outside the resource as a fragment', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.webUrl(),
          fc
            .tuple(fc.constantFrom('Medication', 'Location'), fc.string())
            .map(([resourceType, id]) => `${resourceType}/${id}`)
        ),
        (reference) => {
          // Act
          const id = fragmentIdOf(reference)

          // Assert
          expect(id).toEqual(Option.none())
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should not read a bare # as naming any contained resource', () => {
    expect(fragmentIdOf('#')).toEqual(Option.none())
  })
})

describe('referenceTo / referencedIdOf', () => {
  const resourceTypeArb = fc.constantFrom('Patient', 'ServiceRequest', 'CarePlan')

  it('should write a relative literal reference, and read the id back from it', () => {
    fc.assert(
      fc.property(resourceTypeArb, fc.string({ minLength: 1 }), (resourceType, id) => {
        // Act
        const reference = referenceTo({ resourceType, id })

        // Assert
        expect(reference.reference).toBe(`${resourceType}/${id}`)
        expect(referencedIdOf(reference, resourceType)).toEqual(Option.some(id))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should read no id from a reference to another type, to an empty id, or with no literal', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), (id) => {
        expect(
          referencedIdOf(referenceTo({ resourceType: 'CarePlan', id }), 'ServiceRequest')
        ).toEqual(Option.none())
        expect(
          referencedIdOf(referenceTo({ resourceType: 'ServiceRequest', id: '' }), 'ServiceRequest')
        ).toEqual(Option.none())
        expect(referencedIdOf({ ...sampleReference, reference: null }, 'ServiceRequest')).toEqual(
          Option.none()
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('identifierEquivalence', () => {
  const decodeIdentifier = Schema.decodeUnknownSync(IdentifierSchema)

  it('should hold two identifiers with the same system and value alike, whatever else they carry', () => {
    expect(
      identifierEquivalence(
        decodeIdentifier({ system: 'https://a.example/id', value: '1', use: 'official' }),
        decodeIdentifier({ system: 'https://a.example/id', value: '1' })
      )
    ).toBe(true)
  })

  it.each([
    {
      left: { system: 'https://a.example/id', value: '1' },
      right: { system: 'https://b.example/id', value: '1' },
    },
    {
      left: { system: 'https://a.example/id', value: '1' },
      right: { system: 'https://a.example/id', value: '2' },
    },
    { left: { system: 'https://a.example/id', value: '1' }, right: { value: '1' } },
  ])('should tell $left from $right', ({ left, right }) => {
    expect(identifierEquivalence(decodeIdentifier(left), decodeIdentifier(right))).toBe(false)
  })
})

describe('isQualifiedIdentifier', () => {
  const decodeIdentifier = Schema.decodeUnknownSync(IdentifierSchema)

  test.each([
    [{ system: 'https://source.example/id', value: '7' }, true],
    [{ system: 'https://source.example/id', value: '' }, false],
    [{ system: 'https://source.example/id' }, false],
    [{ value: '7' }, false],
    [{}, false],
  ])('%j → %s', (wire, qualified) => {
    expect(isQualifiedIdentifier(decodeIdentifier(wire))).toBe(qualified)
  })

  it('property: should answer as the qualified identifier schema does', () => {
    const isOfSchema = Schema.is(QualifiedIdentifierSchema)
    fc.assert(
      fc.property(
        fc.option(fc.webUrl().map((url) => new URL(url))),
        fc.option(fc.string()),
        (system, value) => {
          const identifier = { ...sampleIdentifier, system, value }

          expect(isQualifiedIdentifier(identifier)).toBe(isOfSchema(identifier))
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
