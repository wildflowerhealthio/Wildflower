import {
  MatchBasis,
  ResourceMatch,
  EvidenceOfDifferentEntities,
} from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResourceWithId,
  literalReferenceOf,
  sameStoredResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, HashMap, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  ExistingRecord,
  LogicalReferenceMap,
  FileSetRecord,
  type RecordKey,
  RecordKeyed,
  type RecordWithCandidates,
  RecordWithMatches,
} from '../../domain/index.ts'
import { formatRegistry } from '../../formats/index.ts'
import {
  detached,
  exactMatches,
  fileSetRecordOf,
  fuzzyMatches,
  incomingRecordOfFileSetRecords,
  nameBasisGraded,
  noExternalReferenceTargets,
  nothingFoundFor,
  OTHER_SOURCE,
  PATIENT_MATCHED_TO_NONE,
  recordWithMatches,
  serverHolding,
  SOURCE,
  stored,
  storedBrown,
  storedTyra,
  storedTyraUnder,
  tyraA,
  tyraWire,
  tyraWithCandidatesArbitrary,
} from '../../testing/import-plan.test-helpers.ts'
import {
  clinicTyra,
  labTyra,
  nadia,
  namesakeTyra,
  personIn,
  resultByHealthCard,
  resultOfPersonIn,
} from '../../testing/same-person.test-helpers.ts'
import { gradeCandidatesOfImport } from './grade-candidates.ts'
import { groupFileSetRecords } from './group-file-set-records.ts'

/**
 * Covers grading an import's matches: each record graded once, and whose a
 * server record is that shares a number with an incoming record, told by
 * what the server holds of the record's Patient, else by the two references
 * as written.
 */

/** A reference naming the Patient `value` identifies under `system`. */
const patientNamedBy = (value: string, system: string = SOURCE): object => ({
  type: 'Patient',
  identifier: { system, value },
})

const weightWire = {
  resourceType: 'Observation',
  identifier: [{ system: SOURCE, value: 'weight' }],
  status: 'final',
  code: { text: 'Weight' },
}

/**
 * The server records matched to `incoming` by `searchResult`, graded, in an
 * import that also holds Tyra (`incomingTyra`) when `foundForTyra` says what
 * the server holds of her.
 */
const matchedTo = (
  incoming: object,
  searchResult: ResourceMatch.SearchResult,
  foundForTyra: Option.Option<ResourceMatch.SearchResult> = Option.none(),
  incomingTyra: FileSetRecord.Type = tyraA
): readonly ResourceMatch.Type[] => {
  const incomingRecord = fileSetRecordOf(detached(incoming), 'incoming')
  const { records, recordReferences } = groupFileSetRecords([
    ...Option.toArray(Option.as(foundForTyra, incomingTyra)),
    incomingRecord,
  ])
  const { recordsWithMatches } = gradeCandidatesOfImport({
    recordsWithCandidates: serverHolding([
      [RecordKeyed.keyOf(incomingRecord), searchResult],
      ...Option.toArray(
        Option.map(foundForTyra, (found) => [RecordKeyed.keyOf(incomingTyra), found] as const)
      ),
    ])(records),
    recordReferences,
    externalReferenceTargetCandidates: noExternalReferenceTargets(recordReferences.external),
  })
  return Option.getOrThrow(
    Arr.findFirst(recordsWithMatches, (withMatches) =>
      RecordKeyed.sameKey(withMatches, incomingRecord)
    )
  ).matches
}

/** The literals of the server records {@link matchedTo} `incoming` that are another patient's. */
const ofAnotherPatient = (
  incoming: object,
  searchResult: ResourceMatch.SearchResult,
  foundForTyra: Option.Option<ResourceMatch.SearchResult> = Option.none()
): readonly string[] =>
  matchedTo(incoming, searchResult, foundForTyra)
    .filter(({ basis }) =>
      Option.exists(
        MatchBasis.evidenceOfDifferentEntitiesOf(basis),
        EvidenceOfDifferentEntities.$is('PatientsAtOdds')
      )
    )
    .map(({ resource }) => literalReferenceOf(resource))

/** Whether the server's weight, whose subject is `storedSubject`, is another patient's than the import's, whose subject is `incomingSubject`. */
const isWeightOfAnother = (
  incomingSubject: object | undefined,
  storedSubject: object | undefined,
  foundForTyra?: ResourceMatch.SearchResult
): boolean =>
  ofAnotherPatient(
    { ...weightWire, subject: incomingSubject },
    exactMatches(stored({ ...weightWire, id: 'o-1', subject: storedSubject })),
    Option.fromNullable(foundForTyra)
  ).length > 0

/** A stored Tyra keyed by the import's number, born `birthDate`, under `id`. */
const tyraBornOn = (birthDate: string, id: string): FhirResourceWithId =>
  stored({ ...tyraWire('tyra', { birthDate }), id })

/** A stored Tyra keyed by another source, under `p-1`. */
const namesake = stored({ ...tyraWire('tyra-at-other', {}, OTHER_SOURCE), id: 'p-1' })

describe('gradeCandidatesOfImport, the import holding the record’s Patient', () => {
  const byName = fuzzyMatches([namesake, 'probable'])
  const possiblyByName = fuzzyMatches([namesake, 'possible'])
  const byIdentifier = exactMatches(storedTyra)
  const bornAnotherDay = exactMatches(tyraBornOn('1950-06-07', 'p-1'))
  const namesakeByIdentifier = patientNamedBy('tyra-at-other', OTHER_SOURCE)
  const byNameBesideAStranger = ResourceMatch.ExactAndFuzzyMatches({
    candidatesCarryingIdentifier: [tyraBornOn('1950-06-07', 'p-2')],
    matchesByNameOnly: [{ resource: namesake, basis: nameBasisGraded('probable') }],
  })

  it.each([
    ['the literal of her name match', byName, { reference: 'Patient/p-1' }],
    ['an identifier her name match carries', byName, namesakeByIdentifier],
    ['the literal of her identity match', byIdentifier, { reference: 'Patient/p-1' }],
    [
      'her identity match, by a literal beside another identifier',
      byIdentifier,
      { ...namesakeByIdentifier, reference: 'Patient/p-1' },
    ],
    ['the identifier the import names her by', byName, patientNamedBy('tyra')],
    [
      'the identifier the import names her by, beside a literal none of her matches is under',
      byName,
      { ...patientNamedBy('tyra'), reference: 'Patient/p-2' },
    ],
    [
      'her identity match, by a literal that pins a version',
      byIdentifier,
      { reference: 'Patient/p-1/_history/2' },
    ],
  ])('should give none when the server’s names %s', (_, foundForTyra, storedSubject) => {
    expect(isWeightOfAnother(patientNamedBy('tyra'), storedSubject, foundForTyra)).toBe(false)
  })

  it.each([
    ['a literal none of her matches is under', byName, { reference: 'Patient/p-2' }],
    ['an identifier none of her matches carries', byName, patientNamedBy('stranger')],
    [
      'anyone, by a literal, and she has no match',
      ResourceMatch.NothingFound(),
      { reference: 'Patient/p-1' },
    ],
    ['her match born another day', bornAnotherDay, { reference: 'Patient/p-1' }],
    [
      'her match born another day, by the identifier the two share',
      bornAnotherDay,
      patientNamedBy('tyra'),
    ],
    [
      'her identity match’s id on a server that may be another, by an absolute URL',
      byIdentifier,
      { reference: 'https://elsewhere.example/fhir/Patient/p-1' },
    ],
  ])('should give the server record when it names %s', (_, foundForTyra, storedSubject) => {
    expect(isWeightOfAnother(patientNamedBy('tyra'), storedSubject, foundForTyra)).toBe(true)
  })

  it.each([
    ['the literal of a match only possible by name', possiblyByName, { reference: 'Patient/p-1' }],
    ['an identifier a match only possible by name carries', possiblyByName, namesakeByIdentifier],
    [
      'her match born another day, by a number her match born her day carries too',
      exactMatches(tyraBornOn('1990-01-02', 'p-1'), tyraBornOn('1950-06-07', 'p-2')),
      patientNamedBy('tyra'),
    ],
    [
      'her match born another day, found first, by a number her match born her day carries too',
      exactMatches(tyraBornOn('1950-06-07', 'p-2'), tyraBornOn('1990-01-02', 'p-1')),
      patientNamedBy('tyra'),
    ],
  ])(
    'should grade the server record possible, with nothing saying it is another patient’s, when it names %s',
    (_, foundForTyra, storedSubject) => {
      // Act
      const matches = matchedTo(
        { ...weightWire, subject: patientNamedBy('tyra') },
        exactMatches(stored({ ...weightWire, id: 'o-1', subject: storedSubject })),
        Option.some(foundForTyra)
      )

      // Assert
      expect(
        matches.map((match) => [
          ResourceMatch.gradeOf(match),
          MatchBasis.evidenceOfDifferentEntitiesOf(match.basis),
        ])
      ).toEqual([['possible', Option.none()]])
    }
  )

  it.each([
    { howMatched: 'by her identifier, alone', foundForTyra: byIdentifier, grade: 'certain' },
    { howMatched: 'by her family and given names', foundForTyra: byName, grade: 'probable' },
    {
      howMatched: 'by her names, beside a stranger born another day who carries her number',
      foundForTyra: byNameBesideAStranger,
      grade: 'probable',
    },
  ])(
    'should grade her weight $grade when the server’s names the Patient she is matched to $howMatched',
    ({ foundForTyra, grade }) => {
      // Act
      const matches = matchedTo(
        { ...weightWire, subject: patientNamedBy('tyra') },
        exactMatches(stored({ ...weightWire, id: 'o-1', subject: { reference: 'Patient/p-1' } })),
        Option.some(foundForTyra)
      )

      // Assert
      expect(matches.map(ResourceMatch.gradeOf)).toEqual([grade])
    }
  )

  it('should not presume a weight hers whose patient is one of two Tyras under her number, when she states no birth date to tell them by', () => {
    // Arrange — the two born forty years apart
    const undatedTyra = fileSetRecordOf(
      detached(tyraWire('tyra', { birthDate: undefined })),
      'undated'
    )
    const bothUnderHerNumber = exactMatches(
      tyraBornOn('1990-01-02', 'p-1'),
      tyraBornOn('1950-06-07', 'p-2')
    )

    // Act
    const matches = matchedTo(
      { ...weightWire, subject: patientNamedBy('tyra') },
      exactMatches(stored({ ...weightWire, id: 'o-1', subject: { reference: 'Patient/p-2' } })),
      Option.some(bothUnderHerNumber),
      undatedTyra
    )

    // Assert — so a merge into it says that whose weight it is changes
    expect(
      matches.map((match) => [
        ResourceMatch.gradeOf(match),
        ExistingRecord.mayBeOfDifferentPatient(ExistingRecord.Matched({ basis: match.basis })),
      ])
    ).toEqual([['possible', true]])
  })

  it('should read a record that names its Patient by the literal the import writes her under', () => {
    // Arrange
    const provisionalSubject = { reference: FileSetRecord.provisionalLiteralOf(tyraA) }

    // Act
    const isOfAnother = {
      herMatch: isWeightOfAnother(provisionalSubject, { reference: 'Patient/p-1' }, byIdentifier),
      stranger: isWeightOfAnother(provisionalSubject, { reference: 'Patient/p-2' }, byIdentifier),
      underThatLiteral: isWeightOfAnother(
        provisionalSubject,
        provisionalSubject,
        ResourceMatch.NothingFound()
      ),
    }

    // Assert
    expect(isOfAnother).toEqual({ herMatch: false, stranger: true, underThatLiteral: false })
  })

  it('should give only the one of several that is another patient’s', () => {
    // Arrange
    const weightOf = (id: string, patientId: string): FhirResourceWithId =>
      stored({ ...weightWire, id, subject: { reference: `Patient/${patientId}` } })

    // Act
    const strangers = ofAnotherPatient(
      { ...weightWire, subject: patientNamedBy('tyra') },
      exactMatches(weightOf('o-1', 'p-1'), weightOf('o-2', 'p-stranger')),
      Option.some(byIdentifier)
    )

    // Assert
    expect(strangers).toEqual(['Observation/o-2'])
  })
})

describe('gradeCandidatesOfImport, a patient number two Patients of the import carry', () => {
  /** A Patient keyed by `key` under another source, who also carries the chart number 123. */
  const patientCarryingChartNumber = (key: string): FileSetRecord.Type =>
    fileSetRecordOf(
      detached({
        resourceType: 'Patient',
        identifier: [
          { system: OTHER_SOURCE, value: key },
          { system: SOURCE, value: '123' },
        ],
      }),
      key
    )

  it('should grade a server record possible, with nothing saying it is another patient’s, for a record naming its patient by that number, though the server record names its patient the same way', () => {
    // Arrange — neither Patient owns 123, so which of them the weight names is not known
    const incomingWeight = fileSetRecordOf(
      detached({ ...weightWire, subject: patientNamedBy('123') }),
      'weight'
    )
    const { records, recordReferences } = groupFileSetRecords([
      patientCarryingChartNumber('first'),
      patientCarryingChartNumber('second'),
      incomingWeight,
    ])

    // Act
    const { recordsWithMatches } = gradeCandidatesOfImport({
      recordsWithCandidates: serverHolding([
        [
          RecordKeyed.keyOf(incomingWeight),
          exactMatches(stored({ ...weightWire, id: 'o-1', subject: patientNamedBy('123') })),
        ],
      ])(records),
      recordReferences,
      externalReferenceTargetCandidates: noExternalReferenceTargets(recordReferences.external),
    })

    // Assert
    expect(
      recordsWithMatches
        .filter((withMatches) => RecordKeyed.sameKey(withMatches, incomingWeight))
        .flatMap(({ matches }) => matches)
        .map((match) => [
          literalReferenceOf(match.resource),
          ResourceMatch.gradeOf(match),
          Option.map(MatchBasis.evidenceOfDifferentEntitiesOf(match.basis), ({ _tag }) => _tag),
        ])
    ).toEqual([['Observation/o-1', 'possible', Option.none()]])
  })
})

describe('gradeCandidatesOfImport, a patient number a Patient of another file carries too', () => {
  it('should grade a record knowing the Patient of its own file, whom it names by the number', () => {
    // Arrange — the server holds the lab's Tyra, and her result
    const lab = personIn('lab.pdf', { birthDate: '1990-04-02', healthCard: '1234' })
    const clinic = personIn('clinic.har', { birthDate: '1990-04-02', healthCard: '1234' })
    const result = resultByHealthCard('a1c', 'lab.pdf')
    const { records, recordReferences } = groupFileSetRecords([lab, clinic, result])

    // Act
    const { recordsWithMatches } = gradeCandidatesOfImport({
      recordsWithCandidates: serverHolding([
        [RecordKeyed.keyOf(lab), exactMatches({ ...lab.resource, id: 'p-1' })],
        [
          RecordKeyed.keyOf(result),
          exactMatches(
            stored({
              resourceType: 'Observation',
              id: 'o-1',
              identifier: [{ system: SOURCE, value: 'a1c' }],
              status: 'final',
              code: { text: 'A1c' },
              subject: { reference: 'Patient/p-1' },
            })
          ),
        ],
      ])(records),
      recordReferences,
      externalReferenceTargetCandidates: noExternalReferenceTargets(recordReferences.external),
    })

    // Assert
    expect(recordsWithMatches[2]?.matches.map(ResourceMatch.gradeOf)).toEqual(['certain'])
  })
})

describe('gradeCandidatesOfImport, the two references as written', () => {
  it.each([
    ['the server’s names none', patientNamedBy('tyra'), undefined],
    ['the server’s holds a display alone', patientNamedBy('tyra'), { display: 'Tyra Ashford' }],
    ['the import’s names none', undefined, patientNamedBy('tyra')],
    ['the import’s holds a display alone', { display: 'T. Ashford' }, patientNamedBy('tyra')],
    [
      'the server’s adds the literal and a display to the identifier the import’s names',
      patientNamedBy('tyra'),
      { ...patientNamedBy('tyra'), reference: 'Patient/p-1', display: 'Tyra Ashford' },
    ],
  ])('should give none when %s', (_, incomingSubject, storedSubject) => {
    expect(isWeightOfAnother(incomingSubject, storedSubject)).toBe(false)
  })

  it('should read the patient of a type that names it as `patient`', () => {
    // Arrange
    const fluShot = (value: string): object => ({
      resourceType: 'Immunization',
      identifier: [{ system: SOURCE, value: 'flu-shot' }],
      status: 'completed',
      vaccineCode: { text: 'Influenza' },
      occurrenceDateTime: '2026-01-02',
      patient: patientNamedBy(value),
    })

    // Act
    const strangers = ofAnotherPatient(
      fluShot('tyra'),
      exactMatches(stored({ ...fluShot('stranger'), id: 'i-1' }))
    )

    // Assert
    expect(strangers).toEqual(['Immunization/i-1'])
  })

  it('should give none for a source file, whatever subject it and the stored document carry', () => {
    // Arrange
    const sourceFileOn = (value: string): object => ({
      resourceType: 'DocumentReference',
      identifier: [{ system: SOURCE, value: 'file-hash' }],
      status: 'current',
      category: [{ coding: [formatRegistry.dicom.sourceFileFormat.coding] }],
      content: [],
      subject: patientNamedBy(value),
    })

    // Act
    const strangers = ofAnotherPatient(
      sourceFileOn('tyra'),
      exactMatches(stored({ ...sourceFileOn('stranger'), id: 'd-1' }))
    )

    // Assert
    expect(strangers).toEqual([])
  })

  it('property: should give the server record exactly when the two name different patients, whatever else differs', () => {
    const side = fc.record({
      patient: fc.constantFrom('tyra', 'stranger'),
      status: fc.constantFrom('final', 'amended', 'preliminary'),
    })
    fc.assert(
      fc.property(side, side, (ofImport, ofServer) => {
        // Arrange
        const wireOf = ({ patient, status }: typeof ofImport): object => ({
          ...weightWire,
          status,
          subject: patientNamedBy(patient),
        })

        // Act
        const strangers = ofAnotherPatient(
          wireOf(ofImport),
          exactMatches(stored({ ...wireOf(ofServer), id: 'o-1' }))
        )

        // Assert
        expect(strangers).toEqual(ofImport.patient === ofServer.patient ? [] : ['Observation/o-1'])
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

describe('gradeCandidatesOfRecord, the server record under the derived id', () => {
  it('should hold the server record under a record’s derived id among its matches, whatever its search found', () => {
    fc.assert(
      fc.property(tyraWithCandidatesArbitrary, (withCandidates) => {
        // Arrange — a record is never saved as new under the id of one of its matches
        // (`PlanEntry.idIfSavedAsNew`), which keeps a stored record from being
        // replaced only while the one under its derived id is a match

        // Act
        const { matches } = recordWithMatches(withCandidates)

        // Assert
        expect(
          Option.filter(
            withCandidates.serverRecordUnderDerivedId,
            (underDerivedId) =>
              !matches.some(({ resource }) => sameStoredResource(resource, underDerivedId))
          )
        ).toEqual(Option.none())
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('gradeCandidatesOfImport, the import’s external references', () => {
  /** The literal and grade of each match of the Patient a weight names by an identifier no record of the import carries, the server holding `storedPatients` under it. */
  const gradedForPatientOutsideImport = (
    storedPatients: readonly FhirResourceWithId[]
  ): readonly (readonly string[])[] => {
    const { records, recordReferences } = groupFileSetRecords([
      fileSetRecordOf(detached({ ...weightWire, subject: patientNamedBy('tyra') }), 'weight'),
    ])
    const { externalReferenceTargetMatches } = gradeCandidatesOfImport({
      recordsWithCandidates: serverHolding([])(records),
      recordReferences,
      externalReferenceTargetCandidates: LogicalReferenceMap.fromEntries(
        recordReferences.external.map((externalReference) => [externalReference, storedPatients])
      ),
    })
    return HashMap.toValues(externalReferenceTargetMatches).map(([, matches]) =>
      matches.map(
        (match) => `${literalReferenceOf(match.resource)} ${ResourceMatch.gradeOf(match)}`
      )
    )
  }

  it('should grade the only server record that carries an external reference’s identifier certain, each of several possible, and none for none', () => {
    // Act
    const graded = {
      one: gradedForPatientOutsideImport([storedTyra]),
      several: gradedForPatientOutsideImport([storedTyra, storedTyraUnder('p-2')]),
      none: gradedForPatientOutsideImport([]),
    }

    // Assert
    expect(graded).toEqual({
      one: [['Patient/p-1 certain']],
      several: [['Patient/p-1 possible', 'Patient/p-2 possible']],
      none: [[]],
    })
  })
})

const [tyraRecord] = groupFileSetRecords([tyraA]).records
if (tyraRecord === undefined) throw new Error('Tyra makes a record')

describe('gradeCandidatesOfRecord', () => {
  /** Tyra's record with `parts` found for it, as its certain match and the literal and grade of every match. */
  const gradedFor = (
    parts: Pick<RecordWithCandidates.Type, 'searchResult' | 'serverRecordUnderDerivedId'>
  ): unknown => {
    const withMatches = recordWithMatches({
      record: tyraRecord,
      ...parts,
    })
    const literalAndGradeOf = (match: ResourceMatch.Type): string =>
      `${literalReferenceOf(match.resource)} ${ResourceMatch.gradeOf(match)}`
    return {
      certain: Option.map(RecordWithMatches.certainMatchOf(withMatches), literalReferenceOf),
      all: withMatches.matches.map(literalAndGradeOf),
    }
  }
  const bornAnotherDay = stored({ ...tyraWire('tyra', { birthDate: '1950-06-07' }), id: 'p-1' })

  it('should grade the one identity match certain, found by identifier or under the derived id', () => {
    // Act
    const graded = [
      gradedFor({
        searchResult: exactMatches(storedTyraUnder('p-1')),
        serverRecordUnderDerivedId: Option.none(),
      }),
      gradedFor({
        searchResult: ResourceMatch.NothingFound(),
        serverRecordUnderDerivedId: Option.some(storedTyraUnder('p-1')),
      }),
    ]

    // Assert
    const oneCertain = {
      certain: Option.some('Patient/p-1'),
      all: ['Patient/p-1 certain'],
    }
    expect(graded).toEqual([oneCertain, oneCertain])
  })

  it('should grade each of several identity matches probable when its names agree with hers, one found by identifier and one under the derived id among them, and give no certain one', () => {
    // Act
    const graded = gradedFor({
      searchResult: exactMatches(storedTyraUnder('p-1')),
      serverRecordUnderDerivedId: Option.some(storedTyraUnder('p-2')),
    })

    // Assert
    expect(graded).toEqual({
      certain: Option.none(),
      all: ['Patient/p-1 probable', 'Patient/p-2 probable'],
    })
  })

  it('should grade one of several identity matches possible when its given name is another', () => {
    // Arrange
    const withAnotherGivenName = stored({
      ...tyraWire('tyra', { name: [{ family: 'Ashford', given: ['Tess'] }] }),
      id: 'p-2',
    })

    // Act
    const graded = gradedFor({
      searchResult: exactMatches(storedTyraUnder('p-1'), withAnotherGivenName),
      serverRecordUnderDerivedId: Option.none(),
    })

    // Assert
    expect(graded).toEqual({
      certain: Option.none(),
      all: ['Patient/p-1 probable', 'Patient/p-2 possible'],
    })
  })

  it('should grade an identity match born another day possible, found by identifier or under the derived id, and give no certain one', () => {
    // Act
    const graded = [
      gradedFor({
        searchResult: exactMatches(bornAnotherDay),
        serverRecordUnderDerivedId: Option.none(),
      }),
      gradedFor({
        searchResult: ResourceMatch.NothingFound(),
        serverRecordUnderDerivedId: Option.some(bornAnotherDay),
      }),
    ]

    // Assert
    const onePossible = {
      certain: Option.none(),
      all: ['Patient/p-1 possible'],
    }
    expect(graded).toEqual([onePossible, onePossible])
  })

  it('should find a server record to be another patient’s only knowing the record’s patient, and give no certain match for it', () => {
    // Arrange
    const found: RecordWithCandidates.Type = {
      record: incomingRecordOfFileSetRecords([
        fileSetRecordOf(
          detached({ ...weightWire, subject: { reference: 'Patient/tyra' } }),
          'weight'
        ),
      ]),
      searchResult: exactMatches(
        stored({ ...weightWire, id: 'o-1', subject: { reference: 'Patient/stranger' } })
      ),
      serverRecordUnderDerivedId: Option.none(),
    }

    // Act
    const knowingNothing = recordWithMatches(found)
    const knowingPatient = recordWithMatches(found, PATIENT_MATCHED_TO_NONE)

    // Assert
    const evidenceOfDifferentEntitiesOf = (
      withMatches: RecordWithMatches.Type
    ): readonly Option.Option<EvidenceOfDifferentEntities.Type>[] =>
      withMatches.matches.map(({ basis }) => MatchBasis.evidenceOfDifferentEntitiesOf(basis))
    expect({
      knowingNothing: evidenceOfDifferentEntitiesOf(knowingNothing),
      knowingPatient: evidenceOfDifferentEntitiesOf(knowingPatient),
      certain: RecordWithMatches.certainMatchOf(knowingPatient),
    }).toEqual({
      knowingNothing: [Option.none()],
      knowingPatient: [Option.some(EvidenceOfDifferentEntities.PatientsAtOdds())],
      certain: Option.none(),
    })
  })

  it('should give fuzzy matches at the grade the search gave them, and no certain one', () => {
    // Act
    const graded = gradedFor({
      searchResult: fuzzyMatches([storedTyraUnder('p-1'), 'probable'], [storedBrown, 'possible']),
      serverRecordUnderDerivedId: Option.none(),
    })

    // Assert
    expect(graded).toEqual({
      certain: Option.none(),
      all: ['Patient/p-1 probable', `${literalReferenceOf(storedBrown)} possible`],
    })
  })
})

describe('gradeCandidatesOfImport, the import’s people against each other', () => {
  /** Each of `fileSetRecords`' records, by the file it is from, beside those it matches in the import and how surely. */
  const matchesWithIncomingRecordsIn = (
    fileSetRecords: readonly FileSetRecord.Type[]
  ): readonly (readonly [string, readonly (readonly [string, string])[]])[] => {
    const { records, recordReferences } = groupFileSetRecords(fileSetRecords)
    const { recordsWithMatches } = gradeCandidatesOfImport({
      recordsWithCandidates: nothingFoundFor(records),
      recordReferences,
      externalReferenceTargetCandidates: noExternalReferenceTargets(recordReferences.external),
    })
    const fileOf = (key: RecordKey.Type): string =>
      Option.getOrThrow(Arr.findFirst(records, (record) => RecordKeyed.sameKey(record, key)))
        .designation
    return recordsWithMatches.map(({ record, matchesWithIncomingRecords }) => [
      record.designation,
      matchesWithIncomingRecords.map(
        ({ incomingRecord, basis }) => [fileOf(incomingRecord), MatchBasis.gradeOf(basis)] as const
      ),
    ])
  }

  it('should give each Patient the others it matches, best grade first and then in merge order, and none to a record that names a patient or an implied one nothing names', () => {
    // Arrange — the pharmacy only implies its Tyra, so hers comes last in merge order
    const impliedByPharmacy = personIn('pharmacy.har', {}, { isImplied: true })
    const impliedAndNamedByNothing = personIn('nobody.har', {}, { isImplied: true })

    // Act
    const matches = matchesWithIncomingRecordsIn([
      impliedByPharmacy,
      resultOfPersonIn('pharmacy.har'),
      impliedAndNamedByNothing,
      labTyra,
      resultOfPersonIn('lab.pdf'),
      namesakeTyra,
      clinicTyra,
      nadia,
    ])

    // Assert
    expect(matches).toEqual([
      [
        'pharmacy.har',
        [
          ['lab.pdf', 'possible'],
          ['other-lab.pdf', 'possible'],
          ['clinic.har', 'possible'],
        ],
      ],
      ['result-in-pharmacy.har', []],
      ['nobody.har', []],
      [
        'lab.pdf',
        [
          ['clinic.har', 'certain'],
          ['pharmacy.har', 'possible'],
        ],
      ],
      ['result-in-lab.pdf', []],
      ['other-lab.pdf', [['pharmacy.har', 'possible']]],
      [
        'clinic.har',
        [
          ['lab.pdf', 'certain'],
          ['pharmacy.har', 'possible'],
        ],
      ],
      ['nadia.har', []],
    ])
  })
})
