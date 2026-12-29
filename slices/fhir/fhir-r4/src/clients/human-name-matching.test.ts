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
      expected: false,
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
      agreement: Option.none(),
    },
    { stored: 'a Practitioner', storedResource: practitioner(ANN_BROWN), agreement: Option.none() },
  ])(
    'should compare a Patient’s names only with those of $stored',
    ({ storedResource, agreement }) => {
      expect(HumanNameMatching.agreementBetween(query, storedResource)).toEqual(agreement)
    }
  )

  it('should find no agreement for a Patient who states no birth date, though the stored one states none either', () => {
    expect(
      HumanNameMatching.agreementBetween(patient(ANN_BROWN, null), patient(ANN_BROWN, null))
    ).toEqual(Option.none())
  })

  it('should compare two Practitioners by their names alone, and a type matched by identifier only by nothing', () => {
    const organization = decode({ resourceType: 'Organization', name: 'Brown' })

    expect([
      HumanNameMatching.agreementBetween(practitioner(ANN_BROWN), practitioner(ANN_BROWN)),
      HumanNameMatching.agreementBetween(organization, organization),
    ]).toEqual([Option.some(HumanNameAgreement.FamilyAndGiven()), Option.none()])
  })
})
