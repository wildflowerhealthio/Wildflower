import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  EquivalentLiteralReferences,
  type FhirResourceWithId,
  StoredResourceSchema,
} from '../resources/index.ts'
import { gradeExactMatches, MatchBasis, MatchQuery, type PatientOfQuery } from './index.ts'
import { areRecordsOfDifferentPatients } from './records-of-different-patients.ts'

describe('areRecordsOfDifferentPatients', () => {
  it('should take a stored record for hers when it names the stored Patient she is certainly', () => {
    // Arrange
    const tyra = knownAs([[stored(P_7), MatchBasis.IdentifierCarriedByOneRecord()]])

    // Act
    const different = areRecordsOfDifferentPatients(
      tyra,
      stored(weightOf('Patient/tyra')),
      stored(weightOf('Patient/p-7'))
    )

    // Assert
    expect(different).toBe(false)
  })

  it.each([
    { basis: MatchBasis.OnlyFamilyNameAgrees() },
    { basis: MatchBasis.IdentifierSharedByPatientsBornOnDifferentDays() },
  ])(
    "should take a stored record for another patient's when the stored Patient it names is only possibly her ($basis._tag)",
    ({ basis }) => {
      // Arrange
      const tyra = knownAs([[stored(P_7), basis]])

      // Act
      const different = areRecordsOfDifferentPatients(
        tyra,
        stored(weightOf('Patient/tyra')),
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
        knownAs([[stored(P_7), MatchBasis.IdentifierCarriedByOneRecord()]]),
        incoming,
        namingByNumber
      ),
      oneOfTwoIsOnlyPossiblyHer: areRecordsOfDifferentPatients(
        knownAs([
          [stored(P_7), MatchBasis.IdentifierCarriedBySeveralRecords()],
          [p8, MatchBasis.IdentifierSharedByPatientsBornOnDifferentDays()],
        ]),
        incoming,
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
        tyra,
        stored(weightOf('Patient/tyra')),
        stored(weightOf('Patient/p-7'))
      ),
      sameLiteral: areRecordsOfDifferentPatients(
        tyra,
        stored(weightOf('Patient/p-7')),
        stored(weightOf('Patient/p-7'))
      ),
    }

    // Assert
    expect(different).toEqual({ anotherLiteral: true, sameLiteral: false })
  })

  it('should take two literals that name one thing for the same patient', () => {
    // Arrange
    const tyra: PatientOfQuery = {
      matches: [],
      equivalentLiteralReferences: EquivalentLiteralReferences.make([
        ['Patient/tyra', 'tyra'],
        ['Patient/p-7', 'tyra'],
      ]),
    }

    // Act
    const different = areRecordsOfDifferentPatients(
      tyra,
      stored(weightOf('Patient/tyra')),
      stored(weightOf('Patient/p-7'))
    )

    // Assert
    expect(different).toBe(false)
  })

  it('should not take two records for different patients when either names no patient', () => {
    // Arrange
    const tyra = knownAs([[stored(P_7), MatchBasis.OnlyFamilyNameAgrees()]])
    const { subject: _subject, ...noPatient } = weightOf('Patient/unused')

    // Act
    const different = {
      queryNamesNone: areRecordsOfDifferentPatients(
        tyra,
        stored(noPatient),
        stored(weightOf('Patient/p-7'))
      ),
      storedNamesNone: areRecordsOfDifferentPatients(
        tyra,
        stored(weightOf('Patient/tyra')),
        stored(noPatient)
      ),
    }

    // Assert
    expect(different).toEqual({ queryNamesNone: false, storedNamesNone: false })
  })
})

describe('gradeExactMatches', () => {
  const basesOf = (
    exactMatches: readonly FhirResourceWithId[],
    patientOfQuery: Option.Option<PatientOfQuery>
  ): readonly string[] =>
    gradeExactMatches({
      query: MatchQuery.fromResource(stored(weightOf('Patient/tyra'))),
      exactMatches,
      storedUnderDerivedId: Option.none(),
      patientOfQuery,
    }).map(({ basis }) => basis._tag)

  it("should say an exact match is another patient's record before it says how many carry the identifier", () => {
    // Arrange
    const tyra = knownAs([[stored(P_7), MatchBasis.IdentifierCarriedByOneRecord()]])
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
      onlyHers: ['IdentifierCarriedByOneRecord'],
      onlyStrangers: ['IdentifierSharedByRecordsOfDifferentPatients'],
      both: ['IdentifierCarriedBySeveralRecords', 'IdentifierSharedByRecordsOfDifferentPatients'],
    })
  })

  it('should say which stored resource sits under the derived id without carrying the identifier, alone or among several', () => {
    // Arrange
    const carrying = stored(weightOf('Patient/tyra'))
    const underDerivedId = stored({ ...weightOf('Patient/tyra'), id: 'derived', identifier: [] })
    const basesGiven = (
      exactMatches: readonly FhirResourceWithId[],
      storedUnderDerivedId: FhirResourceWithId
    ): readonly string[] =>
      gradeExactMatches({
        query: MatchQuery.fromResource(stored(weightOf('Patient/tyra'))),
        exactMatches,
        storedUnderDerivedId: Option.some(storedUnderDerivedId),
        patientOfQuery: Option.none(),
      }).map(({ resource, basis }) => `${resource.id} ${basis._tag}`)

    // Act
    const bases = {
      alone: basesGiven([], underDerivedId),
      besideOneCarrying: basesGiven([carrying], underDerivedId),
      alsoCarrying: basesGiven([carrying], carrying),
    }

    // Assert
    expect(bases).toEqual({
      alone: ['derived StoredUnderIdDerivedFromIdentifier'],
      besideOneCarrying: [
        'w-1 IdentifierCarriedBySeveralRecords',
        'derived StoredUnderIdDerivedFromIdentifierAmongSeveralRecords',
      ],
      alsoCarrying: ['w-1 IdentifierCarriedByOneRecord'],
    })
  })

  it("should say a stored resource under the derived id is another patient's record before it says how it answers", () => {
    // Arrange
    const tyra = knownAs([[stored(P_7), MatchBasis.IdentifierCarriedByOneRecord()]])
    const strangersUnderDerivedId = stored({
      ...weightOf('Patient/p-9'),
      id: 'derived',
      identifier: [],
    })

    // Act
    const graded = gradeExactMatches({
      query: MatchQuery.fromResource(stored(weightOf('Patient/tyra'))),
      exactMatches: [],
      storedUnderDerivedId: Option.some(strangersUnderDerivedId),
      patientOfQuery: Option.some(tyra),
    })

    // Assert
    expect(graded.map(({ basis }) => basis._tag)).toEqual([
      'IdentifierSharedByRecordsOfDifferentPatients',
    ])
  })

  it('should tell no exact match apart by its patient when nothing is known of the patient of the query', () => {
    // Arrange
    const strangers = stored(weightOf('Patient/p-9'))

    // Act
    const bases = basesOf([strangers], Option.none())

    // Assert
    expect(bases).toEqual(['IdentifierCarriedByOneRecord'])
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

/** What is known of a patient matched to `matches`, each stored Patient on its basis, no two literals equivalent. */
const knownAs = (
  matches: readonly (readonly [FhirResourceWithId, MatchBasis.Type])[]
): PatientOfQuery => ({
  matches: matches.map(([resource, basis]) => ({ resource, basis })),
  equivalentLiteralReferences: EquivalentLiteralReferences.make([]),
})
