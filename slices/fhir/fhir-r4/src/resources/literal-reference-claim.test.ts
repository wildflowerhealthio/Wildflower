import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as LiteralReferenceClaim from './literal-reference-claim.ts'

/**
 * Covers a caller's claims that literals name things: which of them are
 * uncontested, and the literals claimed under each key.
 */

/** Claims over a few literals and keys, so that literals are claimed twice, under one key and under two. */
const claimsArbitrary: fc.Arbitrary<readonly LiteralReferenceClaim.Type[]> = fc.array(
  fc.record({
    literal: fc.constantFrom('Patient/a', 'Patient/b', 'Patient/c', 'Patient/d'),
    keyOfNamed: fc.constantFrom('tyra', 'bea', 'ann'),
  }),
  { maxLength: 12 }
)

/** The keys `claims` claim `literal` under, each once. */
const keysClaimedFor = (
  claims: readonly LiteralReferenceClaim.Type[],
  literal: string
): ReadonlySet<string> =>
  new Set(claims.filter((claim) => claim.literal === literal).map(({ keyOfNamed }) => keyOfNamed))

describe('LiteralReferenceClaim.uncontested', () => {
  it('should keep one claim for a literal claimed under one key, however often, and none for one claimed under two', () => {
    // Arrange
    const claims = [
      LiteralReferenceClaim.make({ literal: 'Patient/a', keyOfNamed: 'tyra' }),
      LiteralReferenceClaim.make({ literal: 'Patient/a', keyOfNamed: 'tyra' }),
      LiteralReferenceClaim.make({ literal: 'Patient/b', keyOfNamed: 'tyra' }),
      LiteralReferenceClaim.make({ literal: 'Patient/c', keyOfNamed: 'tyra' }),
      LiteralReferenceClaim.make({ literal: 'Patient/c', keyOfNamed: 'bea' }),
    ]

    // Act
    const uncontested = LiteralReferenceClaim.uncontested(claims)

    // Assert
    expect(new Set(uncontested)).toEqual(
      new Set([
        { literal: 'Patient/a', keyOfNamed: 'tyra' },
        { literal: 'Patient/b', keyOfNamed: 'tyra' },
      ])
    )
    expect(uncontested).toHaveLength(2)
  })

  it('should give exactly the literals claimed under one key alone, each once, under that key', () => {
    fc.assert(
      fc.property(claimsArbitrary, (claims) => {
        // Act
        const uncontested = LiteralReferenceClaim.uncontested(claims)

        // Assert
        const literalsUnderOneKey = [...new Set(claims.map(({ literal }) => literal))].filter(
          (literal) => keysClaimedFor(claims, literal).size === 1
        )
        expect(uncontested.map(({ literal }) => literal).toSorted()).toEqual(
          literalsUnderOneKey.toSorted()
        )
        for (const { literal, keyOfNamed } of uncontested) {
          expect(keysClaimedFor(claims, literal)).toEqual(new Set([keyOfNamed]))
        }
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })
})

describe('LiteralReferenceClaim.literalsByKeyOfNamed', () => {
  it('should give every literal claimed under each key, by the key, and no key nothing is claimed under', () => {
    fc.assert(
      fc.property(claimsArbitrary, (claims) => {
        // Act
        const literalsByKey = LiteralReferenceClaim.literalsByKeyOfNamed(claims)

        // Assert
        expect(literalsByKey).toEqual(
          Object.fromEntries(
            [...new Set(claims.map(({ keyOfNamed }) => keyOfNamed))].map((key) => [
              key,
              claims.filter(({ keyOfNamed }) => keyOfNamed === key).map(({ literal }) => literal),
            ])
          )
        )
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })
})
