import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { ReferenceSchema } from '../data-types/complex/identifier-and-reference.ts'
import { StoredResourceSchema } from './fhir-resource-with-id.ts'
import { referenceNames } from './reference-names.ts'

/**
 * Covers whether a reference names a stored resource: by the relative
 * literal it sits under, whatever version it pins, never by an absolute
 * one; and, with no literal, by a type and an identifier it carries.
 */

describe('referenceNames', () => {
  it.each([
    { literal: 'Patient/p-7', names: true },
    { literal: 'Patient/p-7/_history/3', names: true },
    { literal: 'Patient/p-8', names: false },
    { literal: 'Practitioner/p-7', names: false },
    { literal: 'https://elsewhere.example/r4/Patient/p-7', names: false },
    { literal: 'urn:uuid:0b0f5a2e-7a56-4a55-9d0f-0f9b6f4f6d11', names: false },
  ])('should say $literal names Patient/p-7: $names', ({ literal, names }) => {
    // Arrange
    const reference = decodeReference({ reference: literal })

    // Act
    const named = referenceNames(reference, P_7)

    // Assert
    expect(named).toBe(names)
  })

  it.each([
    { type: 'Patient', identifier: SHOPPERS_1, names: true },
    { type: 'Patient', identifier: { ...SHOPPERS_1, value: '2' }, names: false },
    { type: 'Practitioner', identifier: SHOPPERS_1, names: false },
  ])(
    'should say a $type numbered $identifier.value names the Patient carrying number 1: $names',
    ({ type, identifier, names }) => {
      // Arrange
      const reference = decodeReference({ type, identifier })

      // Act
      const named = referenceNames(reference, P_7)

      // Assert
      expect(named).toBe(names)
    }
  )

  it('should go by the literal when the reference carries an identifier too', () => {
    // Arrange
    const reference = decodeReference({
      reference: 'Patient/p-8',
      type: 'Patient',
      identifier: SHOPPERS_1,
    })

    // Act
    const named = referenceNames(reference, P_7)

    // Assert
    expect(named).toBe(false)
  })

  it('should name every stored resource that carries the identifier', () => {
    // Arrange
    const reference = decodeReference({ type: 'Patient', identifier: SHOPPERS_1 })
    const twin = stored({ resourceType: 'Patient', id: 'p-9', identifier: [SHOPPERS_1] })

    // Act
    const named = [P_7, twin].map((resource) => referenceNames(reference, resource))

    // Assert
    expect(named).toEqual([true, true])
  })
})

// Helpers

const decodeReference = Schema.decodeUnknownSync(ReferenceSchema)
const stored = Schema.decodeUnknownSync(StoredResourceSchema)

const SHOPPERS_1 = { system: 'https://shoppers.example/customer', value: '1' }

/** The stored Patient `Patient/p-7`, carrying `SHOPPERS_1`. */
const P_7 = stored({ resourceType: 'Patient', id: 'p-7', identifier: [SHOPPERS_1] })
