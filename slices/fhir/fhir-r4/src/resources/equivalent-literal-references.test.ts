import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, HashSet, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  emptyReference,
  makeIdentifier,
  type ReferenceType,
} from '../data-types/complex/identifier-and-reference.ts'
import * as EquivalentLiteralReferences from './equivalent-literal-references.ts'
import * as LiteralReferenceClaim from './literal-reference-claim.ts'
import * as Observation from './observation/observation.ts'
import * as ResourceReferences from './resource-references.ts'

/**
 * Covers which literal references are equivalent by a caller's claims, and
 * how a resource's references are spelt so that equivalent ones are equal.
 */

const LITERALS = ['Patient/a', 'Patient/b', 'Patient/c', 'Patient/d'] as const

/** Claims over a few literals and keys, so that literals are claimed twice, under one key and under two. */
const claimsArbitrary: fc.Arbitrary<readonly LiteralReferenceClaim.Type[]> = fc.array(
  fc.record({
    literal: fc.constantFrom(...LITERALS),
    keyOfNamed: fc.constantFrom('tyra', 'bea', 'ann'),
  }),
  { maxLength: 12 }
)

/** The literals equivalent to `literal` by `claims`, in string order. */
const equivalentsBy = (
  claims: readonly LiteralReferenceClaim.Type[],
  literal: string
): readonly string[] =>
  HashSet.toValues(
    EquivalentLiteralReferences.equivalentsOf(EquivalentLiteralReferences.make(claims), literal)
  ).toSorted()

/** Tyra's record claims `Patient/a` and `Patient/b`; `Patient/c` is claimed for her and for Bea. */
const TYRA_CLAIMS = [
  LiteralReferenceClaim.make({ literal: 'Patient/b', keyOfNamed: 'tyra' }),
  LiteralReferenceClaim.make({ literal: 'Patient/a', keyOfNamed: 'tyra' }),
  LiteralReferenceClaim.make({ literal: 'Patient/c', keyOfNamed: 'tyra' }),
  LiteralReferenceClaim.make({ literal: 'Patient/c', keyOfNamed: 'bea' }),
]

describe('EquivalentLiteralReferences.equivalentsOf', () => {
  it('should take the literals claimed under one key for equivalent, and one claimed under two keys, or under none, for equivalent to itself alone', () => {
    expect({
      claimedForTyra: equivalentsBy(TYRA_CLAIMS, 'Patient/a'),
      claimedForTyraToo: equivalentsBy(TYRA_CLAIMS, 'Patient/b'),
      claimedForTwo: equivalentsBy(TYRA_CLAIMS, 'Patient/c'),
      claimedForNone: equivalentsBy(TYRA_CLAIMS, 'Patient/d'),
    }).toEqual({
      claimedForTyra: ['Patient/a', 'Patient/b'],
      claimedForTyraToo: ['Patient/a', 'Patient/b'],
      claimedForTwo: ['Patient/c'],
      claimedForNone: ['Patient/d'],
    })
  })

  it('should make equivalence reflexive and symmetric, every literal of a set holding the same set', () => {
    fc.assert(
      fc.property(claimsArbitrary, (claims) => {
        for (const literal of LITERALS) {
          // Act
          const equivalents = equivalentsBy(claims, literal)

          // Assert
          expect(equivalents).toContain(literal)
          for (const equivalent of equivalents) {
            expect(equivalentsBy(claims, equivalent)).toEqual(equivalents)
          }
        }
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })
})

const decodeObservation = Schema.decodeUnknownSync(Observation.Schema)

/** A weight whose patient is `subject`, performed by `performer`. */
const weightNaming = (subject: object, performer: object): Observation.Type =>
  decodeObservation({
    resourceType: 'Observation',
    status: 'final',
    code: { text: 'Body weight' },
    subject,
    performer: [performer],
  })

/** Every reference of `resource` as {@link EquivalentLiteralReferences.withReferenceSpellingsUnified} spells it under {@link TYRA_CLAIMS}, by its path. */
const unifiedReferencesOf = (resource: Observation.Type): Record<string, ReferenceType> =>
  Object.fromEntries(
    ResourceReferences.collect(
      EquivalentLiteralReferences.withReferenceSpellingsUnified(
        EquivalentLiteralReferences.make(TYRA_CLAIMS),
        resource
      )
    ).map(({ path, reference }) => [path, reference])
  )

describe('EquivalentLiteralReferences.withReferenceSpellingsUnified', () => {
  const chart = makeIdentifier(new URL('https://ehr.example/chart'), 'c-1')

  it('should spell every literal of a set as the first of them, at any depth, without its display', () => {
    // Act
    const unified = unifiedReferencesOf(
      weightNaming(
        { reference: 'Patient/b', display: 'Tyra Banks' },
        { reference: 'Patient/a', display: 'Tyra' }
      )
    )

    // Assert
    expect(unified).toEqual({
      subject: { ...emptyReference, reference: 'Patient/a' },
      'performer[0]': { ...emptyReference, reference: 'Patient/a' },
    })
  })

  it('should leave a literal claimed under two keys, or under none, as written, without its display', () => {
    // Act
    const unified = unifiedReferencesOf(
      weightNaming(
        { reference: 'Patient/c', display: 'Tyra or Bea' },
        { reference: 'Practitioner/unclaimed', display: 'Dr. Brown' }
      )
    )

    // Assert
    expect(unified).toEqual({
      subject: { ...emptyReference, reference: 'Patient/c' },
      'performer[0]': { ...emptyReference, reference: 'Practitioner/unclaimed' },
    })
  })

  it('should spell a reference by a type and a qualified identifier without its literal and its display, and leave a display alone as it is', () => {
    // Act
    const unified = unifiedReferencesOf(
      weightNaming(
        {
          reference: 'Patient/b',
          type: 'Patient',
          identifier: { system: 'https://ehr.example/chart', value: 'c-1' },
          display: 'Tyra Banks',
        },
        { display: 'Dr. Brown' }
      )
    )

    // Assert
    expect(unified).toEqual({
      subject: { ...emptyReference, type: 'Patient', identifier: chart },
      'performer[0]': { ...emptyReference, display: 'Dr. Brown' },
    })
  })

  it('should make two resources that name one thing by equivalent literals equal', () => {
    // Arrange
    const namingA = weightNaming({ reference: 'Patient/a' }, { reference: 'Patient/a' })
    const namingB = weightNaming({ reference: 'Patient/b' }, { reference: 'Patient/a' })
    const equivalentLiteralReferences = EquivalentLiteralReferences.make(TYRA_CLAIMS)

    // Act
    const [unifiedA, unifiedB] = [namingA, namingB].map((resource) =>
      EquivalentLiteralReferences.withReferenceSpellingsUnified(
        equivalentLiteralReferences,
        resource
      )
    )

    // Assert
    expect({ unifiedA, unifiedB }).toEqual({ unifiedA: namingA, unifiedB: namingA })
  })
})
