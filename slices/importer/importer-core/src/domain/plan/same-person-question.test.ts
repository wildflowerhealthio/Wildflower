import { MatchBasis } from '@wildflowerhealthio/fhir-r4/clients'
import { literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, Option, Order } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  exactMatches,
  fuzzyMatches,
  serverHolding,
  stored,
} from '../../testing/import-plan.test-helpers.ts'
import { planOf, planWith } from '../../testing/resolve-plan.test-helpers.ts'
import {
  clinicTyra,
  labTyra,
  nadia,
  namesakeTyra,
  personIn,
  pharmacyTyra,
  type WrittenPerson,
} from '../../testing/same-person.test-helpers.ts'
import {
  type FileSetRecord,
  ImportPlan,
  RecordChoice,
  RecordDesignation,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
  SamePersonQuestion,
} from '../index.ts'

/**
 * Covers same-person questions: which records of a plan are asked about
 * together, which of them are ticked at first, and what an answer covers.
 */

const keyOf = RecordKeyed.keyOf

/** The file each of `keys`' records of `plan` came from. */
const filesOf = (plan: ImportPlan.Type, keys: readonly RecordKey.Type[]): readonly string[] =>
  keys.map((key) => RecordDesignation.designationOf(Option.getOrThrow(ImportPlan.get(plan, key))))

/** The files of the records `question` of `plan` asks about, and of those it ticks. */
const filesAskedAbout = (
  plan: ImportPlan.Type,
  { records, tickedAtFirst }: SamePersonQuestion.Type
): { readonly records: readonly string[]; readonly tickedAtFirst: readonly string[] } => ({
  records: filesOf(
    plan,
    records.map(({ entry }) => keyOf(entry))
  ),
  tickedAtFirst: filesOf(plan, tickedAtFirst),
})

/** {@link filesAskedAbout} each question of the plan of `people`, on a server holding none of them. */
const questionsAbout = (people: readonly FileSetRecord.Type[]): readonly object[] => {
  const plan = planOf(people)
  return SamePersonQuestion.questionsOf(plan).map((question) => filesAskedAbout(plan, question))
}

/** The only question of `plan`. */
const onlyQuestionOf = (plan: ImportPlan.Type): SamePersonQuestion.Type => {
  const [question, ...others] = SamePersonQuestion.questionsOf(plan)
  if (question === undefined || others.length > 0) throw new Error('The plan has one question')
  return question
}

/** A doctor called Smith or Lee, as the file `fileName` names them. */
const doctorIn = (
  fileName: string,
  family: string,
  given: readonly string[] = []
): FileSetRecord.Type => personIn(fileName, { resourceType: 'Practitioner', family, given })

/** Tyra Banks as the server stores her, under `p-1`. */
const storedTyra = stored({
  resourceType: 'Patient',
  id: 'p-1',
  name: [{ family: 'Banks', given: ['Tyra'] }],
  birthDate: '1990-04-02',
})

describe('SamePersonQuestion.questionsOf', () => {
  it('should ask once about every record that matches another, straight or through others, and about nobody else', () => {
    // Arrange / Act
    const questions = questionsAbout([pharmacyTyra, labTyra, nadia, clinicTyra, namesakeTyra])

    // Assert
    expect(questions).toEqual([
      {
        records: ['pharmacy.har', 'lab.pdf', 'clinic.har', 'other-lab.pdf'],
        tickedAtFirst: ['lab.pdf', 'clinic.har'],
      },
    ])
  })

  it('should hold, for each record, the others it matches, best grade first', () => {
    // Arrange
    const plan = planOf([pharmacyTyra, labTyra, clinicTyra, namesakeTyra])

    // Act
    const { records } = onlyQuestionOf(plan)

    // Assert
    expect(
      records.map(({ entry, matches }) => [
        RecordDesignation.designationOf(entry),
        matches.map(({ incomingRecord, basis }) => [
          ...filesOf(plan, [incomingRecord]),
          MatchBasis.gradeOf(basis),
        ]),
      ])
    ).toEqual([
      [
        'pharmacy.har',
        [
          ['lab.pdf', 'possible'],
          ['clinic.har', 'possible'],
          ['other-lab.pdf', 'possible'],
        ],
      ],
      [
        'lab.pdf',
        [
          ['clinic.har', 'certain'],
          ['pharmacy.har', 'possible'],
        ],
      ],
      [
        'clinic.har',
        [
          ['lab.pdf', 'certain'],
          ['pharmacy.har', 'possible'],
        ],
      ],
      ['other-lab.pdf', [['pharmacy.har', 'possible']]],
    ])
  })

  it('should ask about two people in two questions, a Patient and a doctor of one name among them', () => {
    // Arrange
    const nadiaFromClinic = personIn('nadia-clinic.har', {
      family: 'Okafor',
      given: ['Nadia'],
      birthDate: '1985-07-01',
    })

    // Act
    const questions = questionsAbout([
      nadia,
      labTyra,
      doctorIn('dr-okafor.har', 'Okafor', ['Nadia']),
      clinicTyra,
      nadiaFromClinic,
    ])

    // Assert
    expect(questions).toEqual([
      {
        records: ['nadia.har', 'nadia-clinic.har'],
        tickedAtFirst: ['nadia.har', 'nadia-clinic.har'],
      },
      { records: ['lab.pdf', 'clinic.har'], tickedAtFirst: ['lab.pdf', 'clinic.har'] },
    ])
  })

  it('should keep its records and its ticks once it is answered', () => {
    // Arrange
    const people = [pharmacyTyra, labTyra, clinicTyra]
    const asked = planOf(people)
    const answered = ImportPlan.choose(asked, people.map(keyOf), RecordChoice.SaveAsNewRecord())

    // Act
    const [before, after] = [asked, answered].map((plan) =>
      filesAskedAbout(plan, onlyQuestionOf(plan))
    )

    // Assert
    expect(after).toEqual(before)
  })

  it('should list a record with a server match beside one that has none, offer its server record, and tick neither', () => {
    // Arrange — the server holds the clinic's Tyra by identifier
    const plan = planOf(
      [labTyra, clinicTyra],
      serverHolding([[keyOf(clinicTyra), exactMatches(storedTyra)]])
    )

    // Act
    const question = onlyQuestionOf(plan)

    // Assert
    expect({
      ...filesAskedAbout(plan, question),
      existingRecordsOffered: question.existingRecordsOffered.map(literalReferenceOf),
      clinicMatches: question.records[1]?.matches.map(({ incomingRecord }) => incomingRecord),
    }).toEqual({
      records: ['lab.pdf', 'clinic.har'],
      tickedAtFirst: [],
      existingRecordsOffered: ['Patient/p-1'],
      clinicMatches: [keyOf(labTyra)],
    })
  })

  it('should list and tick a record whose server match is by name only, and offer each server record it may be', () => {
    // Arrange
    const plan = planOf(
      [labTyra, clinicTyra],
      serverHolding([
        [
          keyOf(clinicTyra),
          fuzzyMatches([storedTyra, 'probable'], [{ ...storedTyra, id: 'p-2' }, 'possible']),
        ],
      ])
    )

    // Act
    const question = onlyQuestionOf(plan)

    // Assert
    expect({
      ...filesAskedAbout(plan, question),
      existingRecordsOffered: question.existingRecordsOffered.map(literalReferenceOf),
    }).toEqual({
      records: ['lab.pdf', 'clinic.har'],
      tickedAtFirst: ['lab.pdf', 'clinic.har'],
      existingRecordsOffered: ['Patient/p-1', 'Patient/p-2'],
    })
  })

  it('should offer each server record once, whichever records of it may be that record', () => {
    // Arrange — the clinic's Tyra is on the server by identifier, the pharmacy's may be, by name
    const plan = planOf(
      [labTyra, clinicTyra, pharmacyTyra],
      serverHolding([
        [keyOf(clinicTyra), exactMatches(storedTyra)],
        [
          keyOf(pharmacyTyra),
          fuzzyMatches([storedTyra, 'possible'], [{ ...storedTyra, id: 'p-2' }, 'possible']),
        ],
      ])
    )

    // Act
    const offered = SamePersonQuestion.questionsOf(plan).map(({ existingRecordsOffered }) =>
      existingRecordsOffered.map(literalReferenceOf)
    )

    // Assert
    expect(offered).toEqual([['Patient/p-1', 'Patient/p-2']])
  })

  it('should say a record a question suggests is decided by its answer, and one listed for a server match of its own is not', () => {
    // Arrange
    const plan = planOf(
      [labTyra, clinicTyra],
      serverHolding([[keyOf(clinicTyra), fuzzyMatches([storedTyra, 'possible'])]])
    )

    // Act
    const decided = onlyQuestionOf(plan).records.map(({ entry }) =>
      SamePersonQuestion.isDecidedByAnswer(entry)
    )

    // Assert
    expect(decided).toEqual([true, false])
  })

  it('should ask nothing about records the server holds a match of each of', () => {
    // Arrange
    const plan = planOf(
      [labTyra, clinicTyra],
      serverHolding([
        [keyOf(labTyra), exactMatches(storedTyra)],
        [keyOf(clinicTyra), exactMatches(storedTyra)],
      ])
    )

    // Act & Assert
    expect(SamePersonQuestion.questionsOf(plan)).toEqual([])
  })
})

describe('SamePersonQuestion.questionsOf, what is ticked at first', () => {
  const BORN = '1990-04-02'

  it.each<{
    readonly saying: string
    readonly people: readonly FileSetRecord.Type[]
    readonly ticked: readonly string[]
  }>([
    {
      saying: 'two with one name and birth date',
      people: [personIn('a.har', { birthDate: BORN }), personIn('b.har', { birthDate: BORN })],
      ticked: ['a.har', 'b.har'],
    },
    {
      saying: 'neither of two with one name, one stating no birth date',
      people: [personIn('a.har', {}), personIn('b.har', { birthDate: BORN })],
      ticked: [],
    },
    {
      saying: 'neither of two with one health card number born on different days',
      people: [
        personIn('a.har', { birthDate: BORN, healthCard: '1234' }),
        personIn('b.har', { birthDate: '1962-11-30', healthCard: '1234' }),
      ],
      ticked: [],
    },
    {
      saying: 'neither of two with one health card number and no name in common',
      people: [
        personIn('a.har', { birthDate: BORN, healthCard: '1234' }),
        personIn('b.har', {
          family: 'Okafor',
          given: ['Nadia'],
          birthDate: BORN,
          healthCard: '1234',
        }),
      ],
      ticked: [],
    },
    {
      saying: 'neither of two Patients with a family name and birth date alone in common',
      people: [
        personIn('a.har', { birthDate: BORN }),
        personIn('b.har', { given: ['Nadia'], birthDate: BORN }),
      ],
      ticked: [],
    },
    {
      saying: 'none when two tied through a third are at odds',
      people: [
        personIn('a.har', { birthDate: BORN, healthCard: '1234' }),
        personIn('b.har', { healthCard: '1234' }),
        personIn('c.har', { birthDate: '1962-11-30', healthCard: '1234' }),
      ],
      ticked: [],
    },
    {
      saying: 'neither of two pairs that may be one another',
      people: [
        personIn('a.har', { birthDate: BORN, healthCard: '1234' }),
        personIn('b.har', { birthDate: BORN, healthCard: '1234' }),
        personIn('c.har', { healthCard: '8870' }),
        personIn('d.har', { healthCard: '8870' }),
      ],
      ticked: [],
    },
    {
      saying: 'doctors with one family name, an initial or no first name on some',
      people: [
        doctorIn('a.har', 'Smith', ['J.']),
        doctorIn('b.har', 'Smith'),
        doctorIn('c.har', 'Smith', ['John']),
      ],
      ticked: ['a.har', 'b.har', 'c.har'],
    },
    {
      saying: 'no doctor when a family name alone ties two with different first names',
      people: [
        doctorIn('a.har', 'Lee', ['Anna']),
        doctorIn('b.har', 'Lee'),
        doctorIn('c.har', 'Lee', ['Ben']),
      ],
      ticked: [],
    },
  ])('should tick $saying', ({ people, ticked }) => {
    // Arrange
    const plan = planOf(people)

    // Act
    const { records, tickedAtFirst } = onlyQuestionOf(plan)

    // Assert
    expect({ asked: records.length, ticked: filesOf(plan, tickedAtFirst) }).toEqual({
      asked: people.length,
      ticked,
    })
  })

  it('should not ask about two doctors with one family name and different first names', () => {
    expect(
      questionsAbout([doctorIn('a.har', 'Lee', ['Anna']), doctorIn('b.har', 'Lee', ['Ben'])])
    ).toEqual([])
  })
})

describe('SamePersonQuestion.presumptionOf', () => {
  it('should say why nobody is ticked: no two tied, one person two of whom are at odds, or several people', () => {
    // Arrange
    const BORN = '1990-04-02'
    const born = (birthDate: string, healthCard: string, fileName: string): FileSetRecord.Type =>
      personIn(fileName, { birthDate, healthCard })
    const questions = {
      onePerson: [labTyra, clinicTyra],
      noTwo: [pharmacyTyra, labTyra],
      atOdds: [
        born(BORN, '1234', 'a.har'),
        personIn('b.har', { healthCard: '1234' }),
        born('1962-11-30', '1234', 'c.har'),
      ],
      several: [
        born(BORN, '1234', 'a.har'),
        born(BORN, '1234', 'b.har'),
        personIn('c.har', { healthCard: '8870' }),
        personIn('d.har', { healthCard: '8870' }),
      ],
    }
    const fileOf = ({ entry }: SamePersonQuestion.RecordAskedAbout): string =>
      RecordDesignation.designationOf(entry)

    // Act
    const presumptions = Object.values(questions).map((people) =>
      SamePersonQuestion.Presumption.$match(
        SamePersonQuestion.presumptionOf(onlyQuestionOf(planOf(people)).records),
        {
          NoTwoTheSame: () => 'no two the same',
          OnePerson: ({ records }) => records.map(fileOf),
          OnePersonButAtOdds: ({ records, atOdds: { record, other, evidence } }) => ({
            records: records.map(fileOf),
            atOdds: [fileOf(record), fileOf(other), evidence._tag],
          }),
          SeveralPeople: ({ groups }) => groups.map((group) => group.map(fileOf)),
        }
      )
    )

    // Assert
    expect(presumptions).toEqual([
      ['lab.pdf', 'clinic.har'],
      'no two the same',
      {
        records: ['a.har', 'b.har', 'c.har'],
        atOdds: ['a.har', 'c.har', 'BirthDatesAtOdds'],
      },
      [
        ['a.har', 'b.har'],
        ['c.har', 'd.har'],
      ],
    ])
  })
})

describe('SamePersonQuestion.tickedAtFirstOf', () => {
  it('should tick, of the records still asked about, those presumed one of them alone', () => {
    // Arrange — twins, each in two files, so none is ticked while all four are asked about
    const twinIn = (fileName: string, given: string, healthCard: string): FileSetRecord.Type =>
      personIn(fileName, { given: [given], birthDate: '1990-04-02', healthCard })
    const plan = planOf([
      twinIn('tyra-lab.pdf', 'Tyra', '1234'),
      twinIn('tyra-clinic.har', 'Tyra', '1234'),
      twinIn('nadia-lab.pdf', 'Nadia', '8870'),
      twinIn('nadia-clinic.har', 'Nadia', '8870'),
    ])
    const { records } = onlyQuestionOf(plan)

    // Act
    const ticked = {
      ofAllFour: SamePersonQuestion.tickedAtFirstOf(records),
      ofNadias: SamePersonQuestion.tickedAtFirstOf(records.slice(2)),
    }

    // Assert
    expect({
      ofAllFour: ticked.ofAllFour,
      ofNadias: filesOf(plan, ticked.ofNadias),
    }).toEqual({ ofAllFour: [], ofNadias: ['nadia-lab.pdf', 'nadia-clinic.har'] })
  })
})

describe('SamePersonQuestion.stillUndecidedOf and savedAsNewBesideTicked', () => {
  it('should save as new each record left unticked that matches no other left so, and leave two that do undecided', () => {
    // Arrange — ticking the pharmacy's leaves the namesake alone; leaving it unticked too leaves the two together
    const plan = planOf([pharmacyTyra, labTyra, clinicTyra, namesakeTyra])
    const question = onlyQuestionOf(plan)
    const savedAsNewBeside = (...ticked: readonly FileSetRecord.Type[]): readonly string[] =>
      filesOf(plan, SamePersonQuestion.savedAsNewBesideTicked(plan, question, ticked.map(keyOf)))

    // Act
    const savedAsNew = {
      threeTicked: savedAsNewBeside(pharmacyTyra, labTyra, clinicTyra),
      twoTicked: savedAsNewBeside(labTyra, clinicTyra),
    }

    // Assert
    expect(savedAsNew).toEqual({ threeTicked: ['other-lab.pdf'], twoTicked: [] })
  })

  it('should save as new a record left unticked whose only match left so is one with an uncertain server match, which is decided on its own card', () => {
    // Arrange — the other lab's Tyra may be the server's p-1, and matches only the pharmacy's among those left unticked
    const plan = planOf(
      [pharmacyTyra, labTyra, clinicTyra, namesakeTyra],
      serverHolding([[keyOf(namesakeTyra), fuzzyMatches([storedTyra, 'possible'])]])
    )
    const question = onlyQuestionOf(plan)

    // Act
    const savedAsNew = SamePersonQuestion.savedAsNewBesideTicked(
      plan,
      question,
      [labTyra, clinicTyra].map(keyOf)
    )

    // Assert
    expect({
      listed: filesAskedAbout(plan, question).records,
      savedAsNew: filesOf(plan, savedAsNew),
    }).toEqual({
      listed: ['pharmacy.har', 'lab.pdf', 'clinic.har', 'other-lab.pdf'],
      savedAsNew: ['pharmacy.har'],
    })
  })

  it('should count neither a record with a choice nor one with an uncertain server match as waiting for the answer', () => {
    // Arrange
    const plan = planWith(
      [pharmacyTyra, labTyra, clinicTyra],
      [[pharmacyTyra, RecordChoice.DontAdd()]],
      serverHolding([[keyOf(clinicTyra), fuzzyMatches([storedTyra, 'probable'])]])
    )

    // Act
    const stillUndecided = SamePersonQuestion.stillUndecidedOf(plan, onlyQuestionOf(plan))

    // Assert
    expect(stillUndecided.map(keyOf)).toEqual([keyOf(labTyra)])
  })
})

describe('SamePersonQuestion.questionAskingAbout', () => {
  it('should give the question a record is in, and none for a record in none', () => {
    // Arrange
    const plan = planOf([labTyra, nadia, clinicTyra])

    // Act
    const askingAbout = [clinicTyra, nadia].map((person) =>
      SamePersonQuestion.questionAskingAbout(plan, keyOf(person))
    )

    // Assert
    expect(askingAbout).toEqual([Option.some(onlyQuestionOf(plan)), Option.none()])
  })
})

describe('SamePersonQuestion properties', () => {
  const writtenPersonArbitrary: fc.Arbitrary<WrittenPerson> = fc.record(
    {
      resourceType: fc.constantFrom<'Patient' | 'Practitioner'>('Patient', 'Practitioner'),
      family: fc.constantFrom('Banks', 'Okafor'),
      given: fc.constantFrom(['Tyra'], ['T.'], ['Tyra', 'Belle'], ['Nadia'], []),
      birthDate: fc.constantFrom('1990-04-02', '1962-11-30'),
      healthCard: fc.constantFrom('1234', '8870'),
    },
    { requiredKeys: ['family', 'given'] }
  )

  /** A few people, each in a file of their own, some of them only implied by it. */
  const peopleArbitrary: fc.Arbitrary<readonly FileSetRecord.Type[]> = fc
    .array(fc.tuple(writtenPersonArbitrary, fc.boolean()), { minLength: 1, maxLength: 7 })
    .map(
      Arr.map(([person, isImplied], index) => personIn(`file-${index}.har`, person, { isImplied }))
    )

  /** People, those of them the server holds by identifier, and the people in another order. */
  const importInTwoOrdersArbitrary = peopleArbitrary.chain((people) =>
    fc.record({
      people: fc.constant(people),
      onServer: fc.subarray([...people]),
      reordered: fc.shuffledSubarray([...people], { minLength: people.length }),
    })
  )

  /** The plan of `people`, on a server holding a record of its own of each of `onServer`, found by identifier. */
  const planOnServerHolding = (
    people: readonly FileSetRecord.Type[],
    onServer: readonly FileSetRecord.Type[]
  ): ImportPlan.Type =>
    planOf(
      people,
      serverHolding(
        onServer.map((person) => [
          keyOf(person),
          exactMatches({ ...person.resource, id: `stored-${person.designation}` }),
        ])
      )
    )

  const RUNS = { numRuns: numRunsFor({ base: 100 }) }

  it('should ask about the same records, tick the same and count as many decisions, whatever order the files come in', () => {
    /** What `plan` asks, as one order of its files writes it. */
    const askedInOneOrder = (plan: ImportPlan.Type): object => ({
      questions: SamePersonQuestion.questionsOf(plan)
        .map((question) => filesAskedAbout(plan, question))
        .map(({ records, tickedAtFirst }) => ({
          records: records.toSorted(Order.string),
          tickedAtFirst: tickedAtFirst.toSorted(Order.string),
        }))
        .toSorted(Order.mapInput(Order.string, ({ records }) => records.join())),
      decisions: ImportPlan.keysToDecide(plan).length,
    })

    fc.assert(
      fc.property(importInTwoOrdersArbitrary, ({ people, onServer, reordered }) => {
        // Act
        const [asPicked, asReordered] = [people, reordered].map((inOrder) =>
          askedInOneOrder(planOnServerHolding(inOrder, onServer))
        )

        // Assert
        expect(asReordered).toEqual(asPicked)
      }),
      RUNS
    )
  })

  it('should ask about every record left undecided by its matches in the import in exactly one question, and about no record twice', () => {
    fc.assert(
      fc.property(importInTwoOrdersArbitrary, ({ people, onServer }) => {
        // Arrange
        const plan = planOnServerHolding(people, onServer)

        // Act
        const questions = SamePersonQuestion.questionsOf(plan)

        // Assert
        const askedAbout = questions.flatMap((question) => filesAskedAbout(plan, question).records)
        const undecided = plan.entries
          .filter(RecordReviewed.isUndecided)
          .map(RecordDesignation.designationOf)
        expect({
          repeated: askedAbout.filter((file, index) => askedAbout.indexOf(file) !== index),
          notAskedAbout: undecided.filter((file) => !askedAbout.includes(file)),
          decisions: ImportPlan.keysToDecide(plan).length,
        }).toEqual({ repeated: [], notAskedAbout: [], decisions: questions.length })
      }),
      RUNS
    )
  })
})
