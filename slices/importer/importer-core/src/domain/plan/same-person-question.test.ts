import { MatchBasis } from '@wildflowerhealthio/fhir-r4/clients'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { groupFileSetRecords } from '../../planning/plan-batch/group-file-set-records.ts'
import {
  detached,
  fileSetRecordOf,
  OTHER_SOURCE,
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
  birthDate,
  healthCard,
  isImplied = false,
}: WrittenPerson): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({
      resourceType,
      name: [{ family, given }],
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

/** Each question about `people`. `heldByServer` names the files whose person has a match on the server. */
const questionsAbout = (
  people: readonly WrittenPerson[],
  heldByServer: readonly string[] = []
): readonly QuestionByFileName[] => {
  const fileSetRecords = people.map(recordOf)
  const { records, recordReferences } = groupFileSetRecords(fileSetRecords)
  const fileNameOf = (key: RecordKeyed.Type): string =>
    Option.getOrThrow(
      Option.map(
        Arr.findFirst(Arr.zip(people, fileSetRecords), ([, record]) =>
          RecordKeyed.sameKey(record, key)
        ),
        ([{ fileName }]) => fileName
      )
    )
  const serverMatch = {
    resource: stored({ ...tyraWire('tyra'), id: 'p-1' }),
    basis: MatchBasis.ByIdentifier({
      recordsWithIdentifier: 1,
      nameAgreement: Option.none(),
      evidenceOfDifferentEntities: Option.none(),
      gradeOfPatientMatch: Option.none(),
    }),
  }
  return SamePersonQuestion.questionsAmong(
    records.map((record) =>
      RecordWithMatches.make(record, heldByServer.includes(fileNameOf(record)) ? [serverMatch] : [])
    ),
    recordReferences
  ).map(({ recordKeys, tickedAtFirst, matchingPairs }) => ({
    askedAbout: recordKeys.map(fileNameOf),
    ticked: tickedAtFirst.map(fileNameOf),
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

describe('SamePersonQuestion.questionsAmong', () => {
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

  it('should ask nothing about an implied record nothing references, which is not written', () => {
    // Act & Assert
    expect([
      questionsAbout([lab, clinic]).length,
      questionsAbout([lab, { ...clinic, isImplied: true }]).length,
    ]).toEqual([1, 0])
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
    // Arrange: each is likely the one between them, and they were born on different days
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

  it('should tick doctors who share a family name and could be one', () => {
    // Arrange
    const doctor = { resourceType: 'Practitioner', family: 'Smith' } as const

    // Act & Assert
    expect(
      questionsAbout([
        { ...doctor, fileName: 'j', given: ['J.'] },
        { ...doctor, fileName: 'john', given: ['John'] },
      ])
    ).toMatchObject([{ askedAbout: ['j', 'john'], ticked: ['j', 'john'] }])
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
