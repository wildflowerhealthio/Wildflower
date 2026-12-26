import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { type FhirResourceWithId, StoredResourceSchema } from '../resources/index.ts'
import { gradeCandidatesByIdentifier, MatchBasis, MatchQuery, type ResourceMatch } from './index.ts'
import { areRecordsOfDifferentPatients } from './records-of-different-patients.ts'

describe('areRecordsOfDifferentPatients', () => {
  it('should take a stored record for hers when it names the stored Patient she is certainly', () => {
    // Arrange
    const tyra = knownAs([[stored(P_7), byIdentifier({})]])

    // Act
    const different = areRecordsOfDifferentPatients(
      stored(weightOf('Patient/tyra')),
      tyra,
      stored(weightOf('Patient/p-7'))
    )

    // Assert
    expect(different).toBe(false)
  })

  it.each([
    { basis: MatchBasis.ByNameOnly({ nameAgreement: 'family only' }) },
    { basis: byIdentifier({ toldApartBy: Option.some('birth date') }) },
  ])(
    "should take a stored record for another patient's when the stored Patient it names is only possibly her ($basis._tag)",
    ({ basis }) => {
      // Arrange
      const tyra = knownAs([[stored(P_7), basis]])

      // Act
      const different = areRecordsOfDifferentPatients(
        stored(weightOf('Patient/tyra')),
        tyra,
        stored(weightOf('Patient/p-7'))
      )

      // Assert
      expect(different).toBe(true)
    }
  )

  it('should take a stored record that names its patient by an identifier for hers only when every stored Patient carrying it is taken to be her', () => {
    // Arrange
    const namingByNumber = stored({
      ...weightOf('Patient/unused'),
      subject: { type: 'Patient', identifier: SHOPPERS_1 },
    })
    const p8 = stored({ ...P_7, id: 'p-8' })
    const incoming = stored(weightOf('Patient/tyra'))

    // Act
    const different = {
      oneCarriesIt: areRecordsOfDifferentPatients(
        incoming,
        knownAs([[stored(P_7), byIdentifier({})]]),
        namingByNumber
      ),
      oneOfTwoIsOnlyPossiblyHer: areRecordsOfDifferentPatients(
        incoming,
        knownAs([
          [
            stored(P_7),
            byIdentifier({
              recordsWithIdentifier: 2,
              nameAgreement: Option.some('family and given'),
            }),
          ],
          [p8, byIdentifier({ recordsWithIdentifier: 2, toldApartBy: Option.some('birth date') })],
        ]),
        namingByNumber
      ),
    }

    // Assert
    expect(different).toEqual({ oneCarriesIt: false, oneOfTwoIsOnlyPossiblyHer: true })
  })

  it('should compare the two patient references as written when the stored record names none of the stored Patients matched to her', () => {
    // Arrange
    const tyra = knownAs([])

    // Act
    const different = {
      anotherLiteral: areRecordsOfDifferentPatients(
        stored(weightOf('Patient/tyra')),
        tyra,
        stored(weightOf('Patient/p-7'))
      ),
      sameLiteral: areRecordsOfDifferentPatients(
        stored(weightOf('Patient/p-7')),
        tyra,
        stored(weightOf('Patient/p-7'))
      ),
    }

    // Assert
    expect(different).toEqual({ anotherLiteral: true, sameLiteral: false })
  })

  it('should compare two patients named by an identifier by that identifier, whatever literal either also carries, and take an identifier and a literal alone for different patients', () => {
    // Arrange
    const tyra = knownAs([])
    const weightNaming = (subject: object): FhirResourceWithId =>
      stored({ ...weightOf('Patient/unused'), subject })
    const byShoppers1 = { type: 'Patient', identifier: SHOPPERS_1 }

    // Act
    const different = {
      sameIdentifier: areRecordsOfDifferentPatients(
        weightNaming({ ...byShoppers1, reference: 'Patient/tyra' }),
        tyra,
        weightNaming({ ...byShoppers1, reference: 'Patient/p-7' })
      ),
      anotherIdentifier: areRecordsOfDifferentPatients(
        weightNaming(byShoppers1),
        tyra,
        weightNaming({ type: 'Patient', identifier: { ...SHOPPERS_1, value: 'another' } })
      ),
      identifierAndLiteral: areRecordsOfDifferentPatients(
        weightNaming(byShoppers1),
        tyra,
        weightNaming({ reference: 'Patient/p-7' })
      ),
    }

    // Assert
    expect(different).toEqual({
      sameIdentifier: false,
      anotherIdentifier: true,
      identifierAndLiteral: true,
    })
  })

  it('should not take two records for different patients when either names no patient', () => {
    // Arrange
    const tyra = knownAs([[stored(P_7), MatchBasis.ByNameOnly({ nameAgreement: 'family only' })]])
    const { subject: _subject, ...noPatient } = weightOf('Patient/unused')

    // Act
    const different = {
      queryNamesNone: areRecordsOfDifferentPatients(
        stored(noPatient),
        tyra,
        stored(weightOf('Patient/p-7'))
      ),
      storedNamesNone: areRecordsOfDifferentPatients(
        stored(weightOf('Patient/tyra')),
        tyra,
        stored(noPatient)
      ),
    }

    // Assert
    expect(different).toEqual({ queryNamesNone: false, storedNamesNone: false })
  })
})

describe('gradeCandidatesByIdentifier', () => {
  const basesOf = (
    exactMatches: readonly FhirResourceWithId[],
    storedPatientsMatchedToPatientOfQuery: Option.Option<readonly ResourceMatch.Type[]>
  ): readonly MatchBasis.Type[] =>
    gradeCandidatesByIdentifier({
      query: MatchQuery.fromResource(stored(weightOf('Patient/tyra'))),
      candidatesCarryingIdentifier: exactMatches,
      storedUnderDerivedId: Option.none(),
      storedPatientsMatchedToPatientOfQuery,
    }).map(({ basis }) => basis)

  it("should say an exact match is another patient's record, and count it among those that answer", () => {
    // Arrange
    const tyra = knownAs([[stored(P_7), byIdentifier({})]])
    const hers = stored(weightOf('Patient/p-7'))
    const strangers = stored({ ...weightOf('Patient/p-9'), id: 'w-2' })

    // Act
    const bases = {
      onlyHers: basesOf([hers], Option.some(tyra)),
      onlyStrangers: basesOf([strangers], Option.some(tyra)),
      both: basesOf([hers, strangers], Option.some(tyra)),
    }

    // Assert
    expect(bases).toEqual({
      onlyHers: [byIdentifier({})],
      onlyStrangers: [byIdentifier({ toldApartBy: Option.some('patient') })],
      both: [
        byIdentifier({ recordsWithIdentifier: 2 }),
        byIdentifier({ recordsWithIdentifier: 2, toldApartBy: Option.some('patient') }),
      ],
    })
  })

  it('should say which stored resource sits under the derived id without carrying the identifier, alone or among several', () => {
    // Arrange
    const carrying = stored(weightOf('Patient/tyra'))
    const underDerivedId = stored({ ...weightOf('Patient/tyra'), id: 'derived', identifier: [] })
    const basesGiven = (
      exactMatches: readonly FhirResourceWithId[],
      storedUnderDerivedId: FhirResourceWithId
    ): readonly (readonly [string, MatchBasis.Type])[] =>
      gradeCandidatesByIdentifier({
        query: MatchQuery.fromResource(stored(weightOf('Patient/tyra'))),
        candidatesCarryingIdentifier: exactMatches,
        storedUnderDerivedId: Option.some(storedUnderDerivedId),
        storedPatientsMatchedToPatientOfQuery: Option.none(),
      }).map(({ resource, basis }) => [resource.id, basis])

    // Act
    const bases = {
      alone: basesGiven([], underDerivedId),
      besideOneCarrying: basesGiven([carrying], underDerivedId),
      alsoCarrying: basesGiven([carrying], carrying),
    }

    // Assert
    expect(bases).toEqual({
      alone: [['derived', byIdentifier({ held: 'under derived id' })]],
      besideOneCarrying: [
        ['w-1', byIdentifier({ recordsWithIdentifier: 2 })],
        ['derived', byIdentifier({ held: 'under derived id', recordsWithIdentifier: 2 })],
      ],
      alsoCarrying: [['w-1', byIdentifier({})]],
    })
  })

  it("should say a stored resource under the derived id is another patient's record", () => {
    // Arrange
    const tyra = knownAs([[stored(P_7), byIdentifier({})]])
    const strangersUnderDerivedId = stored({
      ...weightOf('Patient/p-9'),
      id: 'derived',
      identifier: [],
    })

    // Act
    const graded = gradeCandidatesByIdentifier({
      query: MatchQuery.fromResource(stored(weightOf('Patient/tyra'))),
      candidatesCarryingIdentifier: [],
      storedUnderDerivedId: Option.some(strangersUnderDerivedId),
      storedPatientsMatchedToPatientOfQuery: Option.some(tyra),
    })

    // Assert
    expect(graded.map(({ basis }) => basis)).toEqual([
      byIdentifier({ held: 'under derived id', toldApartBy: Option.some('patient') }),
    ])
  })

  it('should tell no exact match apart by its patient when nothing is known of the patient of the query', () => {
    // Arrange
    const strangers = stored(weightOf('Patient/p-9'))

    // Act
    const bases = basesOf([strangers], Option.none())

    // Assert
    expect(bases).toEqual([byIdentifier({})])
  })

  it('should say what the names of each of several Patients carrying one number agree with the query on, so only the one named as it is probable', () => {
    // Arrange
    const sharingNumber = (id: string, name: readonly object[]): FhirResourceWithId =>
      stored({ ...P_7, id, name, birthDate: '1980-02-03' })
    const ann = sharingNumber('ann', [{ family: 'Brown', given: ['Ann'] }])
    const beth = sharingNumber('beth', [{ family: 'Brown', given: ['Beth'] }])
    const unnamed = sharingNumber('unnamed', [])

    // Act
    const graded = gradeCandidatesByIdentifier({
      query: MatchQuery.fromResource(ann),
      candidatesCarryingIdentifier: [ann, beth, unnamed],
      storedUnderDerivedId: Option.none(),
      storedPatientsMatchedToPatientOfQuery: Option.none(),
    })

    // Assert
    expect(
      graded.map(({ resource, basis }) => [resource.id, basis, MatchBasis.gradeOf(basis)])
    ).toEqual([
      [
        'ann',
        byIdentifier({
          recordsWithIdentifier: 3,
          nameAgreement: Option.some('family and given'),
        }),
        'probable',
      ],
      [
        'beth',
        byIdentifier({ recordsWithIdentifier: 3, nameAgreement: Option.some('family only') }),
        'possible',
      ],
      ['unnamed', byIdentifier({ recordsWithIdentifier: 3 }), 'possible'],
    ])
  })

  it('should grade the only Patient carrying the number certain though its name agrees with the query on nothing', () => {
    // Arrange
    const query = stored({
      ...P_7,
      id: 'query',
      name: [{ family: 'Brown', given: ['Ann'] }],
      birthDate: '1980-02-03',
    })
    const renamed = stored({
      ...P_7,
      name: [{ family: 'Green', given: ['Zoe'] }],
      birthDate: '1980-02-03',
    })

    // Act
    const graded = gradeCandidatesByIdentifier({
      query: MatchQuery.fromResource(query),
      candidatesCarryingIdentifier: [renamed],
      storedUnderDerivedId: Option.none(),
      storedPatientsMatchedToPatientOfQuery: Option.none(),
    })

    // Assert
    expect(graded.map(({ basis }) => [basis, MatchBasis.gradeOf(basis)])).toEqual([
      [byIdentifier({}), 'certain'],
    ])
  })
})

// Helpers

const SHOPPERS_1 = { system: 'https://shoppers.example/customer', value: '1' }

/** The stored Patient `Patient/p-7`, carrying `SHOPPERS_1`. */
const P_7 = { resourceType: 'Patient', id: 'p-7', identifier: [SHOPPERS_1] }

interface WeightWire {
  readonly resourceType: 'Observation'
  readonly id: string
  readonly identifier: readonly { readonly system: string; readonly value: string }[]
  readonly status: string
  readonly code: { readonly text: string }
  readonly subject: object
}

/** A weight numbered W-1, stored as `Observation/w-1`, whose patient is `patientLiteral`. */
const weightOf = (patientLiteral: string): WeightWire => ({
  resourceType: 'Observation',
  id: 'w-1',
  identifier: [{ system: 'https://scale.example/reading', value: 'W-1' }],
  status: 'final',
  code: { text: 'Body weight' },
  subject: { reference: patientLiteral },
})

const stored = Schema.decodeUnknownSync(StoredResourceSchema)

/** The stored Patients matched to a patient: each of `matches`, a stored Patient and its basis. */
const knownAs = (
  matches: readonly (readonly [FhirResourceWithId, MatchBasis.Type])[]
): readonly ResourceMatch.Type[] => matches.map(([resource, basis]) => ({ resource, basis }))

/** A basis by identifier with `parts` over these: carried, the only stored resource that answers, the names agreeing on nothing, nothing telling the two apart. */
const byIdentifier = (
  parts: Partial<Extract<MatchBasis.Type, { readonly _tag: 'ByIdentifier' }>>
): MatchBasis.Type =>
  MatchBasis.ByIdentifier({
    held: 'carried',
    recordsWithIdentifier: 1,
    nameAgreement: Option.none(),
    toldApartBy: Option.none(),
    ...parts,
  })
