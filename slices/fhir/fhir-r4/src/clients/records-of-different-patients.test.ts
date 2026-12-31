import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { HumanNameAgreement } from '../data-types/index.ts'
import type { FhirResourceWithId } from '../resources/index.ts'
import { MatchBasis, EvidenceOfDifferentEntities } from './index.ts'
import { byIdentifier, knownAs, P_7, SHOPPERS_1, stored, weightOf } from './match.test-helpers.ts'
import {
  gradeOfPatientMatchBetween,
  patientReferencesOfRecordsDifferAsWritten,
} from './records-of-different-patients.ts'

/** A weight numbered W-1 whose patient is named by `subject`. */
const weightNaming = (subject: object): FhirResourceWithId =>
  stored({ ...weightOf('Patient/unused'), subject })

describe('patientReferencesOfRecordsDifferAsWritten', () => {
  it('should compare the two patient references by the resource their literals name', () => {
    // Act
    const different = {
      anotherLiteral: patientReferencesOfRecordsDifferAsWritten(
        stored(weightOf('Patient/tyra')),
        stored(weightOf('Patient/p-7'))
      ),
      sameLiteral: patientReferencesOfRecordsDifferAsWritten(
        stored(weightOf('Patient/p-7')),
        stored(weightOf('Patient/p-7'))
      ),
      sameResourceAtAVersion: patientReferencesOfRecordsDifferAsWritten(
        stored(weightOf('Patient/p-7')),
        stored(weightOf('Patient/p-7/_history/2'))
      ),
      sameIdOnAnotherServer: patientReferencesOfRecordsDifferAsWritten(
        stored(weightOf('Patient/p-7')),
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

  it('should compare two patients named by an identifier by that identifier, whatever literal or type either also carries, and an identifier and a literal alone by the literal both give, different when one gives none', () => {
    // Arrange
    const byShoppers1 = { type: 'Patient', identifier: SHOPPERS_1 }
    const untyped = (value: string): object => ({ identifier: { ...SHOPPERS_1, value } })

    // Act
    const different = {
      sameIdentifier: patientReferencesOfRecordsDifferAsWritten(
        weightNaming({ ...byShoppers1, reference: 'Patient/tyra' }),
        weightNaming({ ...byShoppers1, reference: 'Patient/p-7' })
      ),
      anotherIdentifier: patientReferencesOfRecordsDifferAsWritten(
        weightNaming(byShoppers1),
        weightNaming({ type: 'Patient', identifier: { ...SHOPPERS_1, value: 'another' } })
      ),
      identifierAndLiteral: patientReferencesOfRecordsDifferAsWritten(
        weightNaming(byShoppers1),
        weightNaming({ reference: 'Patient/p-7' })
      ),
      identifierBesideTheLiteralTheOtherGives: patientReferencesOfRecordsDifferAsWritten(
        weightNaming({ reference: 'Patient/p-7' }),
        weightNaming({ ...byShoppers1, reference: 'Patient/p-7' })
      ),
      identifierBesideAnotherLiteral: patientReferencesOfRecordsDifferAsWritten(
        weightNaming({ reference: 'Patient/tyra' }),
        weightNaming({ ...byShoppers1, reference: 'Patient/p-7' })
      ),
      anotherUntypedIdentifier: patientReferencesOfRecordsDifferAsWritten(
        weightNaming(byShoppers1),
        weightNaming(untyped('another'))
      ),
      sameUntypedIdentifier: patientReferencesOfRecordsDifferAsWritten(
        weightNaming(untyped('1')),
        weightNaming(untyped('1'))
      ),
    }

    // Assert
    expect(different).toEqual({
      sameIdentifier: false,
      anotherIdentifier: true,
      identifierAndLiteral: true,
      identifierBesideTheLiteralTheOtherGives: false,
      identifierBesideAnotherLiteral: true,
      anotherUntypedIdentifier: true,
      sameUntypedIdentifier: false,
    })
  })

  it('should not take two records to name different patients when either names no patient', () => {
    // Arrange
    const { subject: _subject, ...noPatient } = weightOf('Patient/unused')

    // Act
    const different = {
      queryNamesNone: patientReferencesOfRecordsDifferAsWritten(
        stored(noPatient),
        stored(weightOf('Patient/p-7'))
      ),
      storedNamesNone: patientReferencesOfRecordsDifferAsWritten(
        stored(weightOf('Patient/tyra')),
        stored(noPatient)
      ),
    }

    // Assert
    expect(different).toEqual({ queryNamesNone: false, storedNamesNone: false })
  })
})

describe('gradeOfPatientMatchBetween', () => {
  const probablyHer = MatchBasis.ByNameOnly({
    nameAgreement: HumanNameAgreement.FamilyAndGiven(),
    isBirthDateMissing: false,
  })
  const possiblyHer = MatchBasis.ByNameOnly({
    nameAgreement: HumanNameAgreement.FamilyOnly(),
    isBirthDateMissing: false,
  })

  const bornAnotherDay = byIdentifier({
    evidenceOfDifferentEntities: Option.some(EvidenceOfDifferentEntities.BirthDatesAtOdds()),
  })

  it.each([
    { how: 'certainly', basis: byIdentifier({}), grade: 'certain' },
    { how: 'probably', basis: probablyHer, grade: 'probable' },
    { how: 'possibly', basis: possiblyHer, grade: 'possible' },
    { how: 'by her number, born another day,', basis: bornAnotherDay, grade: 'possible' },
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

  it.each([
    { how: 'with a type', subject: { type: 'Patient', identifier: SHOPPERS_1 } },
    { how: 'with no type', subject: { identifier: SHOPPERS_1 } },
  ])(
    'should give the worst grade among the stored Patients a reference by identifier $how names',
    ({ subject }) => {
      // Arrange
      const p8 = stored({ ...P_7, id: 'p-8' })

      // Act
      const grades = {
        oneCarriesIt: gradeOfPatientMatchBetween(
          stored(weightOf('Patient/tyra')),
          knownAs([[stored(P_7), byIdentifier({})]]),
          weightNaming(subject)
        ),
        oneOfTwoIsOnlyProbablyHer: gradeOfPatientMatchBetween(
          stored(weightOf('Patient/tyra')),
          knownAs([
            [stored(P_7), byIdentifier({})],
            [p8, probablyHer],
          ]),
          weightNaming(subject)
        ),
        oneOfTwoIsOnlyPossiblyHer: gradeOfPatientMatchBetween(
          stored(weightOf('Patient/tyra')),
          knownAs([
            [stored(P_7), probablyHer],
            [p8, bornAnotherDay],
          ]),
          weightNaming(subject)
        ),
      }

      // Assert
      expect(grades).toEqual({
        oneCarriesIt: Option.some('certain'),
        oneOfTwoIsOnlyProbablyHer: Option.some('probable'),
        oneOfTwoIsOnlyPossiblyHer: Option.some('possible'),
      })
    }
  )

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
