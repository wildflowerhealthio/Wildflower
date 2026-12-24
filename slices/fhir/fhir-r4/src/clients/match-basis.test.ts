import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { MatchBasis } from './index.ts'

describe('MatchBasis.gradeOf', () => {
  it.each([
    {
      evidence: 'the only record that answers to the identifier',
      basis: byIdentifier({ recordsWithIdentifier: 1 }),
      grade: 'certain',
    },
    {
      evidence: 'the only record that answers, sitting under the derived id',
      basis: byIdentifier({ held: 'under derived id', recordsWithIdentifier: 1 }),
      grade: 'certain',
    },
    {
      evidence: 'one of several that answer, its family and given names agreeing',
      basis: byIdentifier({
        recordsWithIdentifier: 2,
        nameAgreement: Option.some('family and given'),
      }),
      grade: 'probable',
    },
    {
      evidence: 'one of several that answer, only its family name agreeing',
      basis: byIdentifier({ recordsWithIdentifier: 2, nameAgreement: Option.some('family only') }),
      grade: 'possible',
    },
    {
      evidence: 'one of several that answer, its names agreeing on nothing',
      basis: byIdentifier({ recordsWithIdentifier: 2 }),
      grade: 'possible',
    },
    {
      evidence: 'family and given names alone',
      basis: MatchBasis.ByNameOnly({ nameAgreement: 'family and given' }),
      grade: 'probable',
    },
    {
      evidence: 'the family name alone',
      basis: MatchBasis.ByNameOnly({ nameAgreement: 'family only' }),
      grade: 'possible',
    },
    {
      evidence: 'a given name alone',
      basis: MatchBasis.ByNameOnly({ nameAgreement: 'given only' }),
      grade: 'possible',
    },
  ])('should grade $evidence $grade', ({ basis, grade }) => {
    expect(MatchBasis.gradeOf(basis)).toBe(grade)
  })

  it('should grade a match told apart possible, however many answer and whatever the names agree on', () => {
    fc.assert(
      fc.property(byIdentifierArbitrary, toldApartByArbitrary, (basis, toldApartBy) => {
        // Act
        const grade = MatchBasis.gradeOf(
          MatchBasis.ByIdentifier({ ...basis, toldApartBy: Option.some(toldApartBy) })
        )

        // Assert
        expect(grade).toBe('possible')
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should grade the only record that answers certain whatever the names agree on, when nothing tells the two apart', () => {
    fc.assert(
      fc.property(byIdentifierArbitrary, (basis) => {
        // Act
        const grade = MatchBasis.gradeOf(
          MatchBasis.ByIdentifier({
            ...basis,
            recordsWithIdentifier: 1,
            toldApartBy: Option.none(),
          })
        )

        // Assert
        expect(grade).toBe('certain')
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('MatchBasis.toldApartByOf', () => {
  it('should give what tells a match by identifier apart, and nothing for a match by name only', () => {
    expect([
      MatchBasis.toldApartByOf(byIdentifier({ toldApartBy: Option.some('patient') })),
      MatchBasis.toldApartByOf(byIdentifier({})),
      MatchBasis.toldApartByOf(MatchBasis.ByNameOnly({ nameAgreement: 'family and given' })),
    ]).toEqual([Option.some('patient'), Option.none(), Option.none()])
  })
})

// Helpers

type ByIdentifier = Extract<MatchBasis.Type, { readonly _tag: 'ByIdentifier' }>

/** A basis by identifier with `parts` over these: carried, the only stored resource that answers, the names agreeing on nothing, nothing telling the two apart. */
const byIdentifier = (parts: Partial<ByIdentifier>): MatchBasis.Type =>
  MatchBasis.ByIdentifier({
    held: 'carried',
    recordsWithIdentifier: 1,
    nameAgreement: Option.none(),
    toldApartBy: Option.none(),
    ...parts,
  })

const nameAgreementArbitrary: fc.Arbitrary<MatchBasis.NameAgreement> = fc.constantFrom(
  'family and given',
  'family only',
  'given only'
)

const toldApartByArbitrary: fc.Arbitrary<MatchBasis.ToldApartBy> = fc.constantFrom(
  'birth date',
  'patient'
)

/** The parts of any basis by identifier: held either way, one to five answering, the names agreeing on anything or nothing, told apart or not. */
const byIdentifierArbitrary = fc.record({
  held: fc.constantFrom<MatchBasis.IdentifierHeld>('carried', 'under derived id'),
  recordsWithIdentifier: fc.integer({ min: 1, max: 5 }),
  nameAgreement: fc.option(nameAgreementArbitrary, { nil: undefined }).map(Option.fromNullable),
  toldApartBy: fc.option(toldApartByArbitrary, { nil: undefined }).map(Option.fromNullable),
})
