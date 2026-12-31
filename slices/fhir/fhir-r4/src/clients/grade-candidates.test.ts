import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { HumanNameAgreement } from '../data-types/index.ts'
import { type FhirResourceWithId, literalReferenceOf } from '../resources/index.ts'
import {
  gradeCandidates,
  gradeCandidatesByIdentifier,
  MatchBasis,
  MatchQuery,
  PatientOfQuery,
  ResourceMatch,
  EvidenceOfDifferentEntities,
} from './index.ts'
import { byIdentifier, knownAs, P_7, stored, weightOf } from './match.test-helpers.ts'

describe('gradeCandidatesByIdentifier', () => {
  const basesOf = (
    exactMatches: readonly FhirResourceWithId[],
    patientOfQuery: PatientOfQuery.Type
  ): readonly MatchBasis.Type[] =>
    gradeCandidatesByIdentifier({
      query: MatchQuery.fromResource(stored(weightOf('Patient/tyra'))),
      candidatesCarryingIdentifier: exactMatches,
      storedUnderDerivedId: Option.none(),
      patientOfQuery,
    }).map(({ basis }) => basis)

  it("should count another patient's record among those that answer, so her own record beside it is not certain", () => {
    // Arrange
    const tyra = knownAs([[stored(P_7), byIdentifier({})]])
    const hers = stored(weightOf('Patient/p-7'))
    const strangers = stored({ ...weightOf('Patient/p-9'), id: 'w-2' })
    const basisAndGradeOf = (basis: MatchBasis.Type): readonly [MatchBasis.Type, string] => [
      basis,
      MatchBasis.gradeOf(basis),
    ]

    // Act
    const graded = {
      onlyHers: basesOf([hers], PatientOfQuery.MatchedTo({ storedPatients: tyra })).map(
        basisAndGradeOf
      ),
      onlyStrangers: basesOf([strangers], PatientOfQuery.MatchedTo({ storedPatients: tyra })).map(
        basisAndGradeOf
      ),
      both: basesOf([hers, strangers], PatientOfQuery.MatchedTo({ storedPatients: tyra })).map(
        basisAndGradeOf
      ),
    }

    // Assert
    const hersCertainly = { gradeOfPatientMatch: Option.some<'certain'>('certain') }
    const ofAnotherPatient = {
      evidenceOfDifferentEntities: Option.some(EvidenceOfDifferentEntities.PatientsAtOdds()),
    }
    expect(graded).toEqual({
      onlyHers: [[byIdentifier(hersCertainly), 'certain']],
      onlyStrangers: [[byIdentifier(ofAnotherPatient), 'possible']],
      both: [
        [byIdentifier({ recordsWithIdentifier: 2, ...hersCertainly }), 'possible'],
        [byIdentifier({ recordsWithIdentifier: 2, ...ofAnotherPatient }), 'possible'],
      ],
    })
  })

  it("should grade the only record that answers probable when its patient is only probably the query's patient", () => {
    // Arrange
    const tyra = knownAs([
      [
        stored(P_7),
        MatchBasis.ByNameOnly({
          nameAgreement: HumanNameAgreement.FamilyAndGiven(),
          isBirthDateMissing: false,
        }),
      ],
    ])
    const namesakes = stored(weightOf('Patient/p-7'))

    // Act
    const bases = basesOf([namesakes], PatientOfQuery.MatchedTo({ storedPatients: tyra }))

    // Assert
    expect(bases.map((basis) => [basis, MatchBasis.gradeOf(basis)])).toEqual([
      [byIdentifier({ gradeOfPatientMatch: Option.some('probable') }), 'probable'],
    ])
  })

  it("should grade a record whose patient is only possibly the query's patient possible, with no evidence that it is another's", () => {
    // Arrange
    const tyra = knownAs([
      [
        stored(P_7),
        MatchBasis.ByNameOnly({
          nameAgreement: HumanNameAgreement.FamilyOnly(),
          isBirthDateMissing: false,
        }),
      ],
    ])
    const possiblyHers = stored(weightOf('Patient/p-7'))

    // Act
    const bases = basesOf([possiblyHers], PatientOfQuery.MatchedTo({ storedPatients: tyra }))

    // Assert
    expect(
      bases.map((basis) => [
        basis,
        MatchBasis.evidenceOfDifferentEntitiesOf(basis),
        MatchBasis.gradeOf(basis),
      ])
    ).toEqual([
      [byIdentifier({ gradeOfPatientMatch: Option.some('possible') }), Option.none(), 'possible'],
    ])
  })

  it("should hold the patients at odds when the stored record's patient was matched to the query's and is evidently someone else", () => {
    // Arrange
    const bornAnotherDay = byIdentifier({
      evidenceOfDifferentEntities: Option.some(EvidenceOfDifferentEntities.BirthDatesAtOdds()),
    })
    const strangers = stored(weightOf('Patient/p-7'))

    // Act
    const bases = basesOf(
      [strangers],
      PatientOfQuery.MatchedTo({ storedPatients: knownAs([[stored(P_7), bornAnotherDay]]) })
    )

    // Assert
    expect(bases).toEqual([
      byIdentifier({
        evidenceOfDifferentEntities: Option.some(EvidenceOfDifferentEntities.PatientsAtOdds()),
        gradeOfPatientMatch: Option.some('possible'),
      }),
    ])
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
        patientOfQuery: PatientOfQuery.NotCompared(),
      }).map(({ resource, basis }) => [resource.id, basis])

    // Act
    const bases = {
      alone: basesGiven([], underDerivedId),
      besideOneCarrying: basesGiven([carrying], underDerivedId),
      alsoCarrying: basesGiven([carrying], carrying),
    }

    // Assert
    expect(bases).toEqual({
      alone: [['derived', byIdentifier({})]],
      besideOneCarrying: [
        ['w-1', byIdentifier({ recordsWithIdentifier: 2 })],
        ['derived', byIdentifier({ recordsWithIdentifier: 2 })],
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
      patientOfQuery: PatientOfQuery.MatchedTo({ storedPatients: tyra }),
    })

    // Assert
    expect(graded.map(({ basis }) => basis)).toEqual([
      byIdentifier({
        evidenceOfDifferentEntities: Option.some(EvidenceOfDifferentEntities.PatientsAtOdds()),
      }),
    ])
  })

  it('should grade the match between the two patients possible, with no evidence that they are two, when which patient the query names is not known, though the stored record names its patient as the query does', () => {
    // Arrange
    const namedAlike = stored(weightOf('Patient/tyra'))

    // Act
    const graded = gradeCandidatesByIdentifier({
      query: MatchQuery.fromResource(stored(weightOf('Patient/tyra'))),
      candidatesCarryingIdentifier: [namedAlike],
      storedUnderDerivedId: Option.none(),
      patientOfQuery: PatientOfQuery.OneOfSeveral(),
    })

    // Assert
    expect(
      graded.map((match) => [
        match.basis,
        ResourceMatch.gradeOf(match),
        MatchBasis.evidenceOfDifferentEntitiesOf(match.basis),
      ])
    ).toEqual([
      [byIdentifier({ gradeOfPatientMatch: Option.some('possible') }), 'possible', Option.none()],
    ])
  })

  it('should tell no exact match apart by its patient when nothing is known of the patient of the query', () => {
    // Arrange
    const strangers = stored(weightOf('Patient/p-9'))

    // Act
    const bases = basesOf([strangers], PatientOfQuery.NotCompared())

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
      patientOfQuery: PatientOfQuery.NotCompared(),
    })

    // Assert
    expect(
      graded.map(({ resource, basis }) => [resource.id, basis, MatchBasis.gradeOf(basis)])
    ).toEqual([
      [
        'ann',
        byIdentifier({
          recordsWithIdentifier: 3,
          nameAgreement: Option.some(HumanNameAgreement.FamilyAndGiven()),
        }),
        'probable',
      ],
      [
        'beth',
        byIdentifier({
          recordsWithIdentifier: 3,
          nameAgreement: Option.some(HumanNameAgreement.FamilyOnly()),
          evidenceOfDifferentEntities: Option.some(EvidenceOfDifferentEntities.NamesAtOdds()),
        }),
        'possible',
      ],
      ['unnamed', byIdentifier({ recordsWithIdentifier: 3 }), 'possible'],
    ])
  })

  it("should grade the only Patient carrying the number possible when its name is at odds with the query's, and certain when it states none", () => {
    // Arrange
    const query = stored({
      ...P_7,
      id: 'query',
      name: [{ family: 'Brown', given: ['Ann'] }],
      birthDate: '1980-02-03',
    })
    const gradedAgainst = (name: readonly object[]): unknown =>
      gradeCandidatesByIdentifier({
        query: MatchQuery.fromResource(query),
        candidatesCarryingIdentifier: [stored({ ...P_7, name, birthDate: '1980-02-03' })],
        storedUnderDerivedId: Option.none(),
        patientOfQuery: PatientOfQuery.NotCompared(),
      }).map(({ basis }) => [basis, MatchBasis.gradeOf(basis)])

    // Act
    const graded = {
      atOdds: gradedAgainst([{ family: 'Green', given: ['Zoe'] }]),
      unnamed: gradedAgainst([]),
    }

    // Assert
    expect(graded).toEqual({
      atOdds: [
        [
          byIdentifier({
            evidenceOfDifferentEntities: Option.some(EvidenceOfDifferentEntities.NamesAtOdds()),
          }),
          'possible',
        ],
      ],
      unnamed: [[byIdentifier({}), 'certain']],
    })
  })
})

describe('gradeCandidates', () => {
  const ANN_BROWN = { family: 'Brown', given: ['Ann'] }
  const BORN = '1980-02-03'
  const query = MatchQuery.fromResource(
    stored({ ...P_7, id: 'query', name: [ANN_BROWN], birthDate: BORN })
  )
  const storedPatient = (fields: object): FhirResourceWithId =>
    stored({ resourceType: 'Patient', ...fields })
  /** A search that found `resource` by name only, its names agreeing on `nameAgreement`. */
  const foundByName = (
    resource: FhirResourceWithId,
    nameAgreement: HumanNameAgreement.Type
  ): ResourceMatch.SearchResult =>
    ResourceMatch.FuzzyMatches({
      matchesByNameOnly: [
        { resource, basis: MatchBasis.ByNameOnly({ nameAgreement, isBirthDateMissing: false }) },
      ],
    })
  const literalGradeAndBasisOf = (match: ResourceMatch.Type): string =>
    `${literalReferenceOf(match.resource)} ${ResourceMatch.gradeOf(match)} ${match.basis._tag}`

  it('should hold a stored resource under the derived id that the search also found by name once, as a match by identifier', () => {
    // Arrange
    const underDerivedId = storedPatient({ id: 'p-1', name: [ANN_BROWN], birthDate: BORN })

    // Act
    const graded = gradeCandidates({
      query,
      searchResult: foundByName(underDerivedId, HumanNameAgreement.FamilyAndGiven()),
      storedUnderDerivedId: Option.some(underDerivedId),
      patientOfQuery: PatientOfQuery.NotCompared(),
    })

    // Assert
    expect(graded.map(literalGradeAndBasisOf)).toEqual(['Patient/p-1 certain ByIdentifier'])
  })

  it('should put the best grade first, a match by name before a match by identifier it outgrades', () => {
    // Arrange
    const bornAnotherDay = storedPatient({ id: 'p-1', birthDate: '1950-06-07' })
    const namesake = storedPatient({ id: 'p-2', name: [ANN_BROWN], birthDate: BORN })

    // Act
    const graded = gradeCandidates({
      query,
      searchResult: foundByName(namesake, HumanNameAgreement.FamilyAndGiven()),
      storedUnderDerivedId: Option.some(bornAnotherDay),
      patientOfQuery: PatientOfQuery.NotCompared(),
    })

    // Assert
    expect(graded.map(literalGradeAndBasisOf)).toEqual([
      'Patient/p-2 probable ByNameOnly',
      'Patient/p-1 possible ByIdentifier',
    ])
  })
})
