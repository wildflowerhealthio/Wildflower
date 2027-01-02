import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Option, Order, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { HumanNameAgreement } from '../data-types/index.ts'
import { type FhirResource, FhirResourceSchema } from '../resources/index.ts'
import * as EvidenceOfDifferentEntities from './evidence-of-different-entities.ts'
import * as HumanNameMatching from './human-name-matching.ts'
import * as MatchBasis from './match-basis.ts'
import { matchingPairsAmong } from './matching-pairs-among.ts'

const HEALTH_CARD = 'https://province.example/health-card'

/** A person as a file writes them, under the `label` a test reads a pair by. */
interface WrittenPerson {
  readonly label: string
  readonly resourceType?: 'Patient' | 'Practitioner' | 'Organization'
  readonly family?: string
  readonly given?: readonly string[]
  readonly text?: string
  readonly birthDate?: string
  readonly healthCard?: string
}

const resourceOf = ({
  resourceType = 'Patient',
  family,
  given,
  text,
  birthDate,
  healthCard,
}: WrittenPerson): FhirResource =>
  Schema.decodeUnknownSync(FhirResourceSchema)({
    resourceType,
    ...(resourceType === 'Organization'
      ? { name: family }
      : { name: [{ family, given, text }], birthDate }),
    identifier: healthCard === undefined ? [] : [{ system: HEALTH_CARD, value: healthCard }],
  })

/** A written person beside the resource a file gives for them. */
interface PersonWithResource extends WrittenPerson {
  readonly resource: FhirResource
}

const withResource = (person: WrittenPerson): PersonWithResource => ({
  ...person,
  resource: resourceOf(person),
})

/** Each matching pair of `people`, by label, with its grade. */
const gradedPairsAmong = (
  people: readonly WrittenPerson[]
): readonly (readonly [string, string, string])[] =>
  matchingPairsAmong(people.map(withResource)).map(({ pair: [first, second], basis }) => [
    first.label,
    second.label,
    MatchBasis.gradeOf(basis),
  ])

const TYRA = { family: 'Banks', given: ['Tyra'] }

describe('matchingPairsAmong', () => {
  it('should give each matching pair once, in the order of the items, and none for a person who matches nobody', () => {
    // Act
    const pairs = gradedPairsAmong([
      { ...TYRA, label: 'pharmacy' },
      { ...TYRA, label: 'lab', birthDate: '1990-04-02', healthCard: '1234' },
      { label: 'nadia', family: 'Okafor', given: ['Nadia'], birthDate: '1985-07-01' },
      { ...TYRA, label: 'clinic', birthDate: '1990-04-02', healthCard: '1234' },
      { ...TYRA, label: 'namesake', birthDate: '1962-11-30', healthCard: '8870' },
    ])

    // Assert
    expect(pairs).toEqual([
      ['pharmacy', 'lab', 'possible'],
      ['pharmacy', 'clinic', 'possible'],
      ['pharmacy', 'namesake', 'possible'],
      ['lab', 'clinic', 'certain'],
    ])
  })

  it.each([
    {
      saying: 'one record of each, names agreeing, for a shared identifier with nothing at odds',
      second: { ...TYRA, birthDate: '1990-04-02', healthCard: '1234' },
      evidence: Option.none(),
      nameAgreement: Option.some(HumanNameAgreement.FamilyAndGiven()),
    },
    {
      saying: 'birth dates at odds for a shared identifier of two people born on different days',
      second: { ...TYRA, birthDate: '1962-11-30', healthCard: '1234' },
      evidence: Option.some(EvidenceOfDifferentEntities.BirthDatesAtOdds()),
      nameAgreement: Option.none(),
    },
    {
      saying: 'names at odds for a shared identifier of two people no name of whom is the other’s',
      second: {
        family: 'Okafor',
        given: ['Nadia'],
        birthDate: '1990-04-02',
        healthCard: '1234',
      },
      evidence: Option.some(EvidenceOfDifferentEntities.NamesAtOdds()),
      nameAgreement: Option.none(),
    },
  ])('should give $saying', ({ second, evidence, nameAgreement }) => {
    // Arrange
    const lab = withResource({
      ...TYRA,
      label: 'lab',
      birthDate: '1990-04-02',
      healthCard: '1234',
    })
    const other = withResource({ ...second, label: 'other' })

    // Act & Assert
    expect(matchingPairsAmong([lab, other])).toEqual([
      {
        pair: [lab, other],
        basis: MatchBasis.ByIdentifier({
          recordsWithIdentifier: 1,
          nameAgreement,
          evidenceOfDifferentEntities: evidence,
          gradeOfPatientMatch: Option.none(),
        }),
      },
    ])
  })

  it('should take the most two people’s names agree on whichever comes first, when only one covers the other', () => {
    // Arrange
    const tyra = withResource({ ...TYRA, label: 'tyra', birthDate: '1990-04-02' })
    const tyraBelle = withResource({ ...tyra, label: 'tyra belle', given: ['Tyra', 'Belle'] })
    const basis = MatchBasis.ByNameOnly({ nameAgreement: HumanNameAgreement.FamilyAndGiven() })

    // Act & Assert
    expect([matchingPairsAmong([tyra, tyraBelle]), matchingPairsAmong([tyraBelle, tyra])]).toEqual([
      [{ pair: [tyra, tyraBelle], basis }],
      [{ pair: [tyraBelle, tyra], basis }],
    ])
  })

  it('should match doctors by family name, whatever their first names, as possible', () => {
    // Act
    const pairs = gradedPairsAmong([
      { resourceType: 'Practitioner', label: 'Anna Lee', family: 'Lee', given: ['Anna'] },
      { resourceType: 'Practitioner', label: 'Ben Lee', family: 'Lee', given: ['Ben'] },
      { resourceType: 'Practitioner', label: 'J. Smith', family: 'Smith', given: ['J.'] },
      { resourceType: 'Practitioner', label: 'Dr. Smith', text: 'Dr. Smith' },
      { resourceType: 'Practitioner', label: 'John Smith', family: 'Smith', given: ['John'] },
    ])

    // Assert
    expect(pairs).toEqual([
      ['Anna Lee', 'Ben Lee', 'possible'],
      ['J. Smith', 'Dr. Smith', 'possible'],
      ['J. Smith', 'John Smith', 'possible'],
      ['Dr. Smith', 'John Smith', 'possible'],
    ])
  })

  it('should match a doctor whose family name holds initials too with the doctors of that family name, as possible, and not with another family’s', () => {
    // Act
    const pairs = gradedPairsAmong([
      {
        resourceType: 'Practitioner',
        label: 'lab',
        family: 'CHAN',
        given: ['ALEX', 'MIN', 'HO'],
        text: 'ALEX MIN HO CHAN',
      },
      {
        resourceType: 'Practitioner',
        label: 'imaging',
        family: 'CHAN',
        given: ['ALEX', 'MIN', 'HO'],
        text: 'ALEX MIN HO CHAN',
      },
      {
        resourceType: 'Practitioner',
        label: 'pharmacy',
        family: 'M.H. CHAN',
        given: ['ALEX'],
        text: 'M.H. CHAN DR. ALEX',
      },
      { resourceType: 'Practitioner', label: 'Wong', family: 'M.H. WONG', given: ['ALEX'] },
    ])

    // Assert
    expect(pairs).toEqual([
      ['lab', 'imaging', 'probable'],
      ['lab', 'pharmacy', 'possible'],
      ['imaging', 'pharmacy', 'possible'],
    ])
  })

  it('should compare no two resources of different types, and none of a type not matched by name', () => {
    // Arrange
    const tyra = { ...TYRA, birthDate: '1990-04-02', healthCard: '1234' }

    // Act & Assert
    expect(
      gradedPairsAmong([
        { ...tyra, label: 'as a patient' },
        { ...tyra, label: 'as a doctor', resourceType: 'Practitioner' },
        { ...tyra, label: 'as a pharmacy', resourceType: 'Organization' },
        { ...tyra, label: 'as a pharmacy again', resourceType: 'Organization' },
      ])
    ).toEqual([])
  })

  const writtenPersonArbitrary: fc.Arbitrary<Omit<WrittenPerson, 'label'>> = fc.record(
    {
      resourceType: fc.constantFrom<'Patient' | 'Practitioner'>('Patient', 'Practitioner'),
      family: fc.constantFrom('Banks', 'BANKS', 'Lee', 'O', 'Banks Lee'),
      given: fc.subarray(['Tyra', 'T.', 'Belle', 'Nadia']),
      text: fc.constantFrom('Dr. Lee', 'Tyra Banks'),
      birthDate: fc.constantFrom('1990-04-02', '1962-11-30'),
      healthCard: fc.constantFrom('1234', '8870'),
    },
    { requiredKeys: ['resourceType', 'given'] }
  )

  /** Up to eight people, each labelled by where they are in the list. */
  const peopleArbitrary: fc.Arbitrary<readonly WrittenPerson[]> = fc
    .array(writtenPersonArbitrary, { maxLength: 8 })
    .map((people) => people.map((person, index) => ({ ...person, label: String(index) })))

  it('should give every two that share an identifier or whose names agree either way, and no others', () => {
    fc.assert(
      fc.property(peopleArbitrary, (people) => {
        const isMatch = (first: WrittenPerson, second: WrittenPerson): boolean => {
          const sharesHealthCard =
            first.resourceType === second.resourceType &&
            first.healthCard !== undefined &&
            first.healthCard === second.healthCard
          const [one, other] = [resourceOf(first), resourceOf(second)]
          const doNamesAgree =
            Option.isSome(HumanNameMatching.agreementBetween(one, other)) ||
            Option.isSome(HumanNameMatching.agreementBetween(other, one))
          return sharesHealthCard || doNamesAgree
        }
        const expected = people.flatMap((first, index) =>
          people
            .slice(index + 1)
            .filter((second) => isMatch(first, second))
            .map((second) => [first.label, second.label])
        )

        const pairs = matchingPairsAmong(people.map(withResource))

        expect(pairs.map(({ pair }) => pair.map(({ label }) => label))).toEqual(expected)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should give the same pairs on the same bases whatever order the items are in', () => {
    /** The pairs of `people` as one order writes them: each pair's labels in order, the pairs too. */
    const inOneOrder = (people: readonly WrittenPerson[]): readonly object[] =>
      matchingPairsAmong(people.map(withResource))
        .map(({ pair, basis }) => ({
          labels: pair.map(({ label }) => label).toSorted(Order.string),
          basis,
        }))
        .toSorted(Order.mapInput(Order.string, ({ labels }) => labels.join()))

    fc.assert(
      fc.property(
        peopleArbitrary.chain((people) =>
          fc.tuple(
            fc.constant(people),
            fc.shuffledSubarray([...people], { minLength: people.length })
          )
        ),
        ([people, reordered]) => {
          expect(inOneOrder(reordered)).toEqual(inOneOrder(people))
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
