import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { HumanNameAgreement } from '../data-types/index.ts'
import { MatchBasis, MatchGrade, EvidenceOfDifferentEntities } from './index.ts'

describe('MatchBasis.gradeOf', () => {
  it.each([
    {
      evidence: 'the only record that answers to the identifier',
      basis: byIdentifier({ recordsWithIdentifier: 1 }),
      grade: 'certain',
    },
    {
      evidence: 'one of several that answer, its family and given names agreeing',
      basis: byIdentifier({
        recordsWithIdentifier: 2,
        nameAgreement: Option.some(HumanNameAgreement.FamilyAndGiven()),
      }),
      grade: 'probable',
    },
    {
      evidence: 'one of several that answer, only its family name agreeing',
      basis: byIdentifier({
        recordsWithIdentifier: 2,
        nameAgreement: Option.some(HumanNameAgreement.FamilyOnly()),
      }),
      grade: 'possible',
    },
    {
      evidence:
        'one of several that answer, its family and given names agreeing with no birth date to compare',
      basis: byIdentifier({
        recordsWithIdentifier: 2,
        nameAgreement: Option.some(HumanNameAgreement.FamilyAndGivenUndated()),
      }),
      grade: 'possible',
    },
    {
      evidence: 'one of several that answer, its names agreeing on nothing',
      basis: byIdentifier({ recordsWithIdentifier: 2 }),
      grade: 'possible',
    },
    {
      evidence: 'the only record that answers, whose patient is certainly the same',
      basis: byIdentifier({ gradeOfPatientMatch: Option.some('certain') }),
      grade: 'certain',
    },
    {
      evidence: 'the only record that answers, whose patient is only probably the same',
      basis: byIdentifier({ gradeOfPatientMatch: Option.some('probable') }),
      grade: 'probable',
    },
    {
      evidence: 'family and given names alone',
      basis: MatchBasis.ByNameOnly({
        nameAgreement: HumanNameAgreement.FamilyAndGiven(),
      }),
      grade: 'probable',
    },
    {
      evidence: 'family and given names alone, with no birth date to compare',
      basis: MatchBasis.ByNameOnly({
        nameAgreement: HumanNameAgreement.FamilyAndGivenUndated(),
      }),
      grade: 'possible',
    },
    {
      evidence: 'the family name alone',
      basis: MatchBasis.ByNameOnly({
        nameAgreement: HumanNameAgreement.FamilyOnly(),
      }),
      grade: 'possible',
    },
    {
      evidence: 'a given name alone',
      basis: MatchBasis.ByNameOnly({
        nameAgreement: HumanNameAgreement.GivenOnly(),
      }),
      grade: 'possible',
    },
  ])('should grade $evidence $grade', ({ basis, grade }) => {
    expect(MatchBasis.gradeOf(basis)).toBe(grade)
  })

  it('should grade a match with evidence of different entities possible, however many answer, whatever the names agree on and however sure the patients match', () => {
    fc.assert(
      fc.property(byIdentifierArbitrary, evidenceArbitrary, (basis, evidence) => {
        // Act
        const grade = MatchBasis.gradeOf(
          MatchBasis.ByIdentifier({ ...basis, evidenceOfDifferentEntities: Option.some(evidence) })
        )

        // Assert
        expect(grade).toBe('possible')
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should grade the only record that answers certain whatever the names agree on, with no evidence of different entities and no patient compared', () => {
    fc.assert(
      fc.property(byIdentifierArbitrary, (basis) => {
        // Act
        const grade = MatchBasis.gradeOf(
          MatchBasis.ByIdentifier({
            ...basis,
            recordsWithIdentifier: 1,
            evidenceOfDifferentEntities: Option.none(),
            gradeOfPatientMatch: Option.none(),
          })
        )

        // Assert
        expect(grade).toBe('certain')
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it("should never grade a record better than the match between the two records' patients", () => {
    fc.assert(
      fc.property(byIdentifierArbitrary, gradeArbitrary, (basis, gradeOfPatientMatch) => {
        // Act
        const grade = MatchBasis.gradeOf(
          MatchBasis.ByIdentifier({
            ...basis,
            gradeOfPatientMatch: Option.some(gradeOfPatientMatch),
          })
        )

        // Assert
        expect(MatchGrade.worseOf(grade, gradeOfPatientMatch)).toBe(grade)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('MatchBasis.evidenceOfDifferentEntitiesOf', () => {
  it('should give the evidence a match by identifier holds, and none for a match by name only', () => {
    expect([
      MatchBasis.evidenceOfDifferentEntitiesOf(
        byIdentifier({
          evidenceOfDifferentEntities: Option.some(EvidenceOfDifferentEntities.BirthDatesAtOdds()),
        })
      ),
      MatchBasis.evidenceOfDifferentEntitiesOf(byIdentifier({})),
      MatchBasis.evidenceOfDifferentEntitiesOf(
        MatchBasis.ByNameOnly({
          nameAgreement: HumanNameAgreement.FamilyAndGiven(),
        })
      ),
    ]).toEqual([
      Option.some(EvidenceOfDifferentEntities.BirthDatesAtOdds()),
      Option.none(),
      Option.none(),
    ])
  })

  it('should read no evidence off how sure it is that two records are of one patient, however unsure', () => {
    expect(
      GRADES_GIVEN.map((gradeOfPatientMatch) => [
        gradeOfPatientMatch,
        MatchBasis.evidenceOfDifferentEntitiesOf(
          byIdentifier({ gradeOfPatientMatch: Option.some(gradeOfPatientMatch) })
        ),
      ])
    ).toEqual([
      ['certain', Option.none()],
      ['probable', Option.none()],
      ['possible', Option.none()],
    ])
  })
})

// Helpers

type ByIdentifier = Extract<MatchBasis.Type, { readonly _tag: 'ByIdentifier' }>

/** A basis by identifier with `parts` over these: the only stored resource that answers, the names agreeing on nothing, no evidence of different entities, no patient compared. */
const byIdentifier = (parts: Partial<ByIdentifier>): MatchBasis.Type =>
  MatchBasis.ByIdentifier({
    recordsWithIdentifier: 1,
    nameAgreement: Option.none(),
    evidenceOfDifferentEntities: Option.none(),
    gradeOfPatientMatch: Option.none(),
    ...parts,
  })

/** `arbitrary`'s values, each `Some`, or `None`. */
const optionOf = <A>(arbitrary: fc.Arbitrary<A>): fc.Arbitrary<Option.Option<A>> =>
  fc.oneof(fc.constant(Option.none()), arbitrary.map(Option.some))

const nameAgreementArbitrary: fc.Arbitrary<HumanNameAgreement.Type> = fc.constantFrom(
  HumanNameAgreement.FamilyAndGiven(),
  HumanNameAgreement.FamilyOnly(),
  HumanNameAgreement.GivenOnly()
)

const evidenceArbitrary: fc.Arbitrary<EvidenceOfDifferentEntities.Type> = fc.constantFrom(
  EvidenceOfDifferentEntities.BirthDatesAtOdds(),
  EvidenceOfDifferentEntities.NamesAtOdds(),
  EvidenceOfDifferentEntities.PatientsAtOdds()
)

/** The grades a match takes: `certainly-not` is given by nothing. */
const GRADES_GIVEN: readonly MatchGrade.Type[] = ['certain', 'probable', 'possible']

const gradeArbitrary: fc.Arbitrary<MatchGrade.Type> = fc.constantFrom(...GRADES_GIVEN)

/** The parts of any basis by identifier: one to five answering, the names agreeing on anything or nothing, with or without evidence of different entities, the patients compared or not. */
const byIdentifierArbitrary = fc.record({
  recordsWithIdentifier: fc.integer({ min: 1, max: 5 }),
  nameAgreement: optionOf(nameAgreementArbitrary),
  evidenceOfDifferentEntities: optionOf(evidenceArbitrary),
  gradeOfPatientMatch: optionOf(gradeArbitrary),
})
