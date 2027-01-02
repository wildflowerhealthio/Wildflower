import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { HumanNameAgreement } from '../data-types/index.ts'
import { type FhirResource, FhirResourceSchema } from '../resources/index.ts'
import * as HumanNameMatching from './human-name-matching.ts'

const decode = Schema.decodeUnknownSync(FhirResourceSchema)

const ANN_BROWN = [{ family: 'Brown', given: ['Ann'] }]

const patient = (name: readonly object[], birthDate: string | null): FhirResource =>
  decode({ resourceType: 'Patient', name, ...(birthDate === null ? {} : { birthDate }) })

const practitioner = (name: readonly object[]): FhirResource =>
  decode({ resourceType: 'Practitioner', name })

describe('HumanNameMatching.canCompare', () => {
  it.each([
    {
      saying: 'a Patient with a family name and a birth date',
      resource: patient(ANN_BROWN, '1980-02-03'),
      expected: true,
    },
    {
      saying: 'a Patient with a family name and no birth date',
      resource: patient(ANN_BROWN, null),
      expected: true,
    },
    {
      saying: 'a Patient with a birth date and no family name',
      resource: patient([{ given: ['Ann'] }], '1980-02-03'),
      expected: false,
    },
    {
      saying: 'a Practitioner with a family name',
      resource: practitioner(ANN_BROWN),
      expected: true,
    },
    {
      saying: 'a Practitioner with no family name',
      resource: practitioner([{ given: ['Ann'] }]),
      expected: false,
    },
    {
      saying: 'a type matched by identifier only',
      resource: decode({ resourceType: 'Organization', name: 'Brown' }),
      expected: false,
    },
  ])('should give $expected for $saying', ({ resource, expected }) => {
    expect(HumanNameMatching.canCompare(resource)).toBe(expected)
  })
})

describe('HumanNameMatching.agreementBetween', () => {
  const query = patient(ANN_BROWN, '1980-02-03')

  it.each([
    {
      stored: 'a Patient born the same day',
      storedResource: patient(ANN_BROWN, '1980-02-03'),
      agreement: Option.some(HumanNameAgreement.FamilyAndGiven()),
    },
    {
      stored: 'a Patient born another day',
      storedResource: patient(ANN_BROWN, '1980-02-04'),
      agreement: Option.none(),
    },
    {
      stored: 'a Patient who states no birth date',
      storedResource: patient(ANN_BROWN, null),
      agreement: Option.some(HumanNameAgreement.FamilyAndGivenUndated()),
    },
    { stored: 'a Practitioner', storedResource: practitioner(ANN_BROWN), agreement: Option.none() },
  ])(
    'should compare a Patient’s names with those of $stored by whether their birth dates allow it',
    ({ storedResource, agreement }) => {
      expect(HumanNameMatching.agreementBetween(query, storedResource)).toEqual(agreement)
    }
  )

  it('should agree with no birth date to compare only on the family and given names, whichever states more of them', () => {
    const ann = patient(ANN_BROWN, null)
    const annMarie = patient([{ family: 'Brown', given: ['Ann', 'Marie'] }], '1980-02-03')
    const beth = patient([{ family: 'Brown', given: ['Beth'] }], '1980-02-03')
    const brown = patient([{ family: 'Brown' }], '1980-02-03')
    const both = Option.some(HumanNameAgreement.FamilyAndGivenUndated())

    expect(
      [
        [ann, ann],
        [ann, annMarie],
        [annMarie, ann],
        [ann, beth],
        [ann, brown],
      ].map(([first = ann, second = ann]) => HumanNameMatching.agreementBetween(first, second))
    ).toEqual([both, both, both, Option.none(), Option.none()])
  })

  it('should compare two Practitioners by their names alone, and a type matched by identifier only by nothing', () => {
    const organization = decode({ resourceType: 'Organization', name: 'Brown' })

    expect([
      HumanNameMatching.agreementBetween(practitioner(ANN_BROWN), practitioner(ANN_BROWN)),
      HumanNameMatching.agreementBetween(organization, organization),
    ]).toEqual([Option.some(HumanNameAgreement.FamilyAndGiven()), Option.none()])
  })
})
