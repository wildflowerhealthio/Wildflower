import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { HumanNameAgreement } from '../data-types/index.ts'
import type { FhirResourceWithId } from '../resources/index.ts'
import { MatchBasis, EvidenceOfDifferentEntities } from './index.ts'
import { byIdentifier, knownAs, P_7, SHOPPERS_1, stored, weightOf } from './match.test-helpers.ts'
import {
  areRecordsOfDifferentPatients,
  gradeOfPatientMatchBetween,
} from './records-of-different-patients.ts'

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
    { basis: MatchBasis.ByNameOnly({ nameAgreement: HumanNameAgreement.FamilyOnly() }) },
    {
      basis: byIdentifier({
        evidenceOfDifferentEntities: Option.some(EvidenceOfDifferentEntities.BornOnDifferentDays()),
      }),
    },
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
              nameAgreement: Option.some(HumanNameAgreement.FamilyAndGiven()),
            }),
          ],
          [
            p8,
            byIdentifier({
              recordsWithIdentifier: 2,
              evidenceOfDifferentEntities: Option.some(
                EvidenceOfDifferentEntities.BornOnDifferentDays()
              ),
            }),
          ],
        ]),
        namingByNumber
      ),
    }

    // Assert
    expect(different).toEqual({ oneCarriesIt: false, oneOfTwoIsOnlyPossiblyHer: true })
  })

  it('should compare the two patient references by the resource their literals name when the stored record names none of the stored Patients matched to her', () => {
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
      sameResourceAtAVersion: areRecordsOfDifferentPatients(
        stored(weightOf('Patient/p-7')),
        tyra,
        stored(weightOf('Patient/p-7/_history/2'))
      ),
      sameIdOnAnotherServer: areRecordsOfDifferentPatients(
        stored(weightOf('Patient/p-7')),
        tyra,
        stored(weightOf('https://elsewhere.example/fhir/Patient/p-7'))
      ),
    }

    // Assert
    expect(different).toEqual({
      anotherLiteral: true,
      sameLiteral: false,
      sameResourceAtAVersion: false,
      sameIdOnAnotherServer: true,
    })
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

  it('should compare a stored patient named by an identifier with no type as one with it', () => {
    // Arrange
    const weightNaming = (subject: object): FhirResourceWithId =>
      stored({ ...weightOf('Patient/unused'), subject })
    const untyped = (value: string): object => ({ identifier: { ...SHOPPERS_1, value } })

    // Act
    const different = {
      anotherIdentifier: areRecordsOfDifferentPatients(
        weightNaming({ type: 'Patient', identifier: SHOPPERS_1 }),
        knownAs([]),
        weightNaming(untyped('another'))
      ),
      sameIdentifier: areRecordsOfDifferentPatients(
        weightNaming(untyped('1')),
        knownAs([]),
        weightNaming(untyped('1'))
      ),
      carriedByTheStoredPatientSheIs: areRecordsOfDifferentPatients(
        stored(weightOf('Patient/tyra')),
        knownAs([[stored(P_7), byIdentifier({})]]),
        weightNaming(untyped('1'))
      ),
    }

    // Assert
    expect(different).toEqual({
      anotherIdentifier: true,
      sameIdentifier: false,
      carriedByTheStoredPatientSheIs: false,
    })
  })

  it('should not take two records for different patients when either names no patient', () => {
    // Arrange
    const tyra = knownAs([
      [stored(P_7), MatchBasis.ByNameOnly({ nameAgreement: HumanNameAgreement.FamilyOnly() })],
    ])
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

describe('gradeOfPatientMatchBetween', () => {
  const probablyHer = MatchBasis.ByNameOnly({ nameAgreement: HumanNameAgreement.FamilyAndGiven() })
  const possiblyHer = MatchBasis.ByNameOnly({ nameAgreement: HumanNameAgreement.FamilyOnly() })

  it.each([
    { how: 'certainly', basis: byIdentifier({}), grade: 'certain' },
    { how: 'probably', basis: probablyHer, grade: 'probable' },
    { how: 'possibly', basis: possiblyHer, grade: 'possible' },
  ])(
    'should give $grade for a stored record that names the stored Patient she $how is',
    ({ basis, grade }) => {
      // Act
      const gradeOfPatientMatch = gradeOfPatientMatchBetween(
        stored(weightOf('Patient/tyra')),
        knownAs([[stored(P_7), basis]]),
        stored(weightOf('Patient/p-7'))
      )

      // Assert
      expect(gradeOfPatientMatch).toEqual(Option.some(grade))
    }
  )

  it('should give the worst grade among the stored Patients a reference by identifier names', () => {
    // Arrange
    const namingByNumber = stored({
      ...weightOf('Patient/unused'),
      subject: { type: 'Patient', identifier: SHOPPERS_1 },
    })

    // Act
    const gradeOfPatientMatch = gradeOfPatientMatchBetween(
      stored(weightOf('Patient/tyra')),
      knownAs([
        [stored(P_7), byIdentifier({})],
        [stored({ ...P_7, id: 'p-8' }), probablyHer],
      ]),
      namingByNumber
    )

    // Assert
    expect(gradeOfPatientMatch).toEqual(Option.some('probable'))
  })

  it('should give none when the stored record names none of the stored Patients matched to her, and when either names no patient', () => {
    // Arrange
    const tyra = knownAs([[stored(P_7), byIdentifier({})]])
    const { subject: _subject, ...noPatient } = weightOf('Patient/unused')

    // Act
    const grades = {
      namesAnother: gradeOfPatientMatchBetween(
        stored(weightOf('Patient/tyra')),
        tyra,
        stored(weightOf('Patient/p-9'))
      ),
      queryNamesNone: gradeOfPatientMatchBetween(
        stored(noPatient),
        tyra,
        stored(weightOf('Patient/p-7'))
      ),
      storedNamesNone: gradeOfPatientMatchBetween(
        stored(weightOf('Patient/tyra')),
        tyra,
        stored(noPatient)
      ),
    }

    // Assert
    expect(grades).toEqual({
      namesAnother: Option.none(),
      queryNamesNone: Option.none(),
      storedNamesNone: Option.none(),
    })
  })
})
