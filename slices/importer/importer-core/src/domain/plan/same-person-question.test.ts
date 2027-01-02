import { MatchBasis } from '@wildflowerhealthio/fhir-r4/clients'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { groupFileSetRecords } from '../../planning/plan-batch/group-file-set-records.ts'
import {
  detached,
  fileSetRecordOf,
  observationWire,
  OTHER_SOURCE,
  SOURCE,
  stored,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { type FileSetRecord, RecordKeyed, RecordWithMatches, SamePersonQuestion } from '../index.ts'

/**
 * Covers which records of an import are asked about together, and which of
 * them start ticked. What makes two a match is the matcher's
 * (`matchingPairsAmong`).
 */

const HEALTH_CARD = 'https://province.example/health-card'

/** A person as the file `fileName` writes them. */
interface WrittenPerson {
  readonly fileName: string
  readonly resourceType?: 'Patient' | 'Practitioner'
  readonly family?: string
  readonly given?: readonly string[]
  /** The whole name as text, in place of its parts. */
  readonly text?: string
  readonly birthDate?: string
  readonly healthCard?: string
  /** Whether no file holds the person, and a reference only names them. */
  readonly isImplied?: boolean
}

/** A question by file name: who is asked about, who starts ticked, and which pairs match, with the grade. */
interface QuestionByFileName {
  readonly askedAbout: readonly string[]
  readonly ticked: readonly string[]
  readonly pairs: readonly (readonly [string, string, string])[]
}

/** `person`'s record, keyed by an account number of its file's own, so no two files' are one record. */
const recordOf = ({
  fileName,
  resourceType = 'Patient',
  family = 'Banks',
  given = ['Tyra'],
  text,
  birthDate,
  healthCard,
  isImplied = false,
}: WrittenPerson): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({
      resourceType,
      name: [text === undefined ? { family, given } : { text }],
      birthDate,
      identifier: [
        { system: OTHER_SOURCE, value: `account-in-${fileName}` },
        ...(healthCard === undefined ? [] : [{ system: HEALTH_CARD, value: healthCard }]),
      ],
    }),
    fileName,
    fileName,
    { isImplied }
  )

/** A result in `fileName` of the person it holds, whom it names by their account number there. */
const resultOfPersonIn = (fileName: string): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({
      ...observationWire,
      identifier: [{ system: SOURCE, value: `result-in-${fileName}` }],
      subject: {
        type: 'Patient',
        identifier: { system: OTHER_SOURCE, value: `account-in-${fileName}` },
      },
    }),
    `result-in-${fileName}`,
    fileName
  )

/** Each question about `people`. `heldByServer` names the files whose person has a match on the server, only a possible one, and `referenced` those whose person another record references. */
const questionsAbout = (
  people: readonly WrittenPerson[],
  heldByServer: readonly string[] = [],
  referenced: readonly string[] = []
): readonly QuestionByFileName[] => {
  const fileSetRecords = people.map(recordOf)
  const { records, recordReferences } = groupFileSetRecords([
    ...fileSetRecords,
    ...referenced.map(resultOfPersonIn),
  ])
  const fileNameOf = (key: RecordKeyed.Type): string =>
    Option.getOrThrow(
      Option.map(
        Arr.findFirst(Arr.zip(people, fileSetRecords), ([, record]) =>
          RecordKeyed.sameKey(record, key)
        ),
        ([{ fileName }]) => fileName
      )
    )
  const keysHeldByServer = Arr.zip(people, fileSetRecords)
    .filter(([{ fileName }]) => heldByServer.includes(fileName))
    .map(([, record]) => RecordKeyed.keyOf(record))
  const serverMatch = {
    resource: stored({ ...tyraWire('tyra'), id: 'p-1' }),
    basis: MatchBasis.ByIdentifier({
      recordsWithIdentifier: 2,
      nameAgreement: Option.none(),
      evidenceOfDifferentEntities: Option.none(),
      gradeOfPatientMatch: Option.none(),
    }),
  }
  return SamePersonQuestion.questionsAbout(
    SamePersonQuestion.groupsAmong(
      records.map((record) =>
        RecordWithMatches.make(
          record,
          keysHeldByServer.some((key) => RecordKeyed.sameKey(key, record)) ? [serverMatch] : []
        )
      ),
      recordReferences
    )
  ).map(({ recordKeys, presumedOnePerson, matchingPairs }) => ({
    askedAbout: recordKeys.map(fileNameOf),
    ticked: presumedOnePerson.map(fileNameOf),
    pairs: matchingPairs.map(({ pair: [first, second], basis }) => [
      fileNameOf(first),
      fileNameOf(second),
      MatchBasis.gradeOf(basis),
    ]),
  }))
}

const pharmacy = { fileName: 'pharmacy' }
const lab = { fileName: 'lab', birthDate: '1990-04-02', healthCard: '1234' }
const clinic = { fileName: 'clinic', birthDate: '1990-04-02', healthCard: '1234' }
const namesake = { fileName: 'namesake', birthDate: '1962-11-30', healthCard: '8870' }
const nadia = {
  fileName: 'nadia',
  family: 'Okafor',
  given: ['Nadia'],
  birthDate: '1985-07-01',
}

describe('SamePersonQuestion.questionsAbout', () => {
  it('should ask once about everyone who matches, straight or through another, with the likely ones ticked', () => {
    // Act & Assert
    expect(questionsAbout([pharmacy, lab, nadia, clinic, namesake])).toEqual([
      {
        askedAbout: ['pharmacy', 'lab', 'clinic', 'namesake'],
        ticked: ['lab', 'clinic'],
        pairs: [
          ['pharmacy', 'lab', 'possible'],
          ['pharmacy', 'clinic', 'possible'],
          ['pharmacy', 'namesake', 'possible'],
          ['lab', 'clinic', 'certain'],
        ],
      },
    ])
  })

  it('should ask about two people apart when nothing links them', () => {
    // Act & Assert
    expect(
      questionsAbout([lab, nadia, clinic, { ...nadia, fileName: 'nadia again' }])
    ).toMatchObject([
      { askedAbout: ['lab', 'clinic'], ticked: ['lab', 'clinic'] },
      { askedAbout: ['nadia', 'nadia again'], ticked: ['nadia', 'nadia again'] },
    ])
  })

  it('should ask nothing about a group the server may hold any record of, and still ask about the others', () => {
    // Arrange
    const people = [pharmacy, lab, namesake, nadia, { ...nadia, fileName: 'nadia again' }]

    // Act & Assert: the namesake matches the lab's only through the pharmacy's
    expect(questionsAbout(people, ['lab'])).toMatchObject([
      { askedAbout: ['nadia', 'nadia again'] },
    ])
  })

  it('should ask about an implied record, after the decoded ones, only when another record references it', () => {
    // Arrange
    const people = [{ ...clinic, isImplied: true }, lab]

    // Act & Assert
    expect([questionsAbout(people), questionsAbout(people, [], ['clinic'])]).toMatchObject([
      [],
      [{ askedAbout: ['lab', 'clinic'] }],
    ])
  })

  it('should tick none when several people are each likely, since which is meant is not known', () => {
    // Act & Assert
    expect(
      questionsAbout([pharmacy, lab, clinic, namesake, { ...namesake, fileName: 'namesake again' }])
    ).toMatchObject([
      { askedAbout: ['pharmacy', 'lab', 'clinic', 'namesake', 'namesake again'], ticked: [] },
    ])
  })

  it('should tick none when two linked as one person are at odds', () => {
    // Arrange: each could be the one between them, who states no given name, and they share a number
    const between = {
      fileName: 'between',
      resourceType: 'Practitioner',
      given: [],
      healthCard: '1',
    } as const
    const anna = { ...between, fileName: 'anna', given: ['Anna'] }
    const ben = { ...between, fileName: 'ben', given: ['Ben'] }

    // Act & Assert
    expect(questionsAbout([between, anna, ben])).toMatchObject([
      { askedAbout: ['between', 'anna', 'ben'], ticked: [] },
    ])
  })

  it('should tick none when two linked through an undated record were born on different days', () => {
    // Arrange: all three share a health card number
    const undated = { ...pharmacy, healthCard: '1234' }

    // Act & Assert
    expect(questionsAbout([undated, lab, { ...namesake, healthCard: '1234' }])).toMatchObject([
      { askedAbout: ['pharmacy', 'lab', 'namesake'], ticked: [] },
    ])
  })

  it.each([
    [['Dr. Smith', 'Anna Smith', 'Ben Smith'], []],
    [['J. Smith', 'John Smith', 'Jane Smith'], []],
    [['John Smith Jr', 'John Smith Sr'], []],
    [['Dr. Smith', 'J. Smith', 'John Smith'], []],
    [
      ['Dr. Smith', 'John Smith', 'Dr. John Smith'],
      ['John Smith', 'Dr. John Smith'],
    ],
  ])('should tick, of doctors named only as text %j, %j', (names, ticked) => {
    // Act & Assert
    expect(
      questionsAbout(
        names.map((text) => ({ fileName: text, resourceType: 'Practitioner' as const, text }))
      )
    ).toMatchObject([{ askedAbout: names, ticked }])
  })

  it('should tick none of two doctors whose given names are only in the text beside their family name', () => {
    // Arrange
    const doctorNamed = (text: string): FileSetRecord.Type =>
      fileSetRecordOf(
        detached({
          resourceType: 'Practitioner',
          name: [{ family: 'Smith', text }],
          identifier: [{ system: OTHER_SOURCE, value: text }],
        }),
        text,
        text
      )
    const { records, recordReferences } = groupFileSetRecords(
      ['Anna Smith', 'Ben Smith'].map(doctorNamed)
    )

    // Act
    const questions = SamePersonQuestion.questionsAbout(
      SamePersonQuestion.groupsAmong(
        records.map((record) => RecordWithMatches.unmatched(record)),
        recordReferences
      )
    )

    // Assert
    expect(questions).toMatchObject([{ presumedOnePerson: [] }])
  })

  it('should tick doctors whose family and given names agree, and not one who shares the family name alone', () => {
    // Arrange
    const doctor = { resourceType: 'Practitioner', family: 'Smith' } as const

    // Act & Assert
    expect(
      questionsAbout([
        { ...doctor, fileName: 'j', given: ['J.'] },
        { ...doctor, fileName: 'john', given: ['John'] },
        { ...doctor, fileName: 'john again', given: ['John'] },
      ])
    ).toMatchObject([{ askedAbout: ['j', 'john', 'john again'], ticked: ['john', 'john again'] }])
  })

  it('should ask once about every doctor of one last name, ticking only those named alike, and not about a doctor whose family name shares only initials', () => {
    // Arrange
    const inFull = {
      resourceType: 'Practitioner',
      family: 'CHAN',
      given: ['ALEX', 'MIN', 'HO'],
    } as const
    const doctor = { resourceType: 'Practitioner', given: ['ALEX'] } as const

    // Act & Assert
    expect(
      questionsAbout([
        { ...inFull, fileName: 'lab' },
        { ...inFull, fileName: 'imaging' },
        { ...doctor, fileName: 'pharmacy', family: 'M.H. CHAN' },
        { ...doctor, fileName: 'ben', family: 'CHAN', given: ['BEN'] },
        { ...doctor, fileName: 'wong', family: 'M.H. WONG' },
      ])
    ).toMatchObject([
      { askedAbout: ['lab', 'imaging', 'pharmacy', 'ben'], ticked: ['lab', 'imaging'] },
    ])
  })

  it('should ask about each record once at most, tick only those asked about, and ask the same whatever order the files are in', () => {
    const peopleArbitrary = fc
      .array(
        fc.record(
          {
            family: fc.constantFrom('Banks', 'BANKS', 'Okafor'),
            given: fc.constantFrom(['Tyra'], ['Tyra', 'Belle'], ['Nadia']),
            birthDate: fc.constantFrom('1990-04-02', '1962-11-30'),
            healthCard: fc.constantFrom('1234', '8870'),
          },
          { requiredKeys: ['family', 'given'] }
        ),
        { maxLength: 7 }
      )
      .map((people) => people.map((person, index) => ({ ...person, fileName: String(index) })))

    /** Who each question asks about and ticks, in no order. */
    const asSets = (people: readonly WrittenPerson[]): HashSet.HashSet<string> =>
      HashSet.fromIterable(
        questionsAbout(people).map(({ askedAbout, ticked }) =>
          JSON.stringify([askedAbout.toSorted(), ticked.toSorted()])
        )
      )

    fc.assert(
      fc.property(
        peopleArbitrary.chain((people) =>
          fc.tuple(
            fc.constant(people),
            fc.shuffledSubarray([...people], { minLength: people.length })
          )
        ),
        ([people, reordered]) => {
          const questions = questionsAbout(people)
          const everyoneAsked = questions.flatMap(({ askedAbout }) => askedAbout)
          expect(Arr.dedupe(everyoneAsked)).toEqual(everyoneAsked)
          for (const { askedAbout, ticked } of questions) {
            expect(askedAbout).toEqual(expect.arrayContaining([...ticked]))
            expect(ticked).not.toHaveLength(1)
          }
          expect(asSets(reordered)).toEqual(asSets(people))
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
