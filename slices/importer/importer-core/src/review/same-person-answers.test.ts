import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Either, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  type FileSetRecord,
  ImportPlan,
  RecordChoice,
  RecordDesignation,
  RecordKeyed,
  SamePersonQuestion,
} from '../domain/index.ts'
import { labelsOf, writtenBy } from '../testing/combined-records.test-helpers.ts'
import {
  detached,
  fileSetRecordOf,
  fuzzyMatches,
  serverHolding,
  SOURCE,
  stored,
} from '../testing/import-plan.test-helpers.ts'
import { planOf } from '../testing/resolve-plan.test-helpers.ts'
import {
  HEALTH_CARD,
  personIn,
  resultByHealthCard,
  type WrittenPerson,
} from '../testing/same-person.test-helpers.ts'
import { applySamePersonAnswer } from './apply-same-person-answer.ts'
import { chooseExisting } from './choose-existing.ts'
import {
  combineIncomingRecords,
  CombineRefusal,
  recordsToCombineOf,
} from './combine-incoming-records.ts'
import { possibleMergesOf, possibleMergesOfRecord } from './possible-merges.ts'
import { editOfTerminalFrom, synthesizedCombinationOf } from './synthesize-combined-resource.ts'

/**
 * Covers what becomes of an import once the reviewer says who is one person:
 * which Patient each record is written on, whatever rule about files would
 * have said so before.
 */

const keyOf = RecordKeyed.keyOf

const BORN = '1990-04-02'

const byCard = { type: 'Patient', identifier: { system: HEALTH_CARD, value: '1234' } }

/** `plan` with the question about `people` answered: all of them kept separate. */
const keptSeparate = (
  plan: ImportPlan.Type,
  people: readonly FileSetRecord.Type[]
): ImportPlan.Type =>
  Either.getOrThrow(
    applySamePersonAnswer(plan, { combination: Option.none(), savedAsNew: people.map(keyOf) })
  )

/** `plan` with `people` said to be one person, with what the reviewer is shown accepted as it is. */
const saidToBeOne = (
  plan: ImportPlan.Type,
  people: readonly FileSetRecord.Type[]
): ImportPlan.Type => {
  const recordsToCombine = Option.getOrThrow(recordsToCombineOf(plan, people.map(keyOf)))
  const synthesizedCombination = Either.getOrThrow(synthesizedCombinationOf(plan, recordsToCombine))
  return Either.getOrThrow(
    applySamePersonAnswer(plan, {
      combination: Option.some({
        ...recordsToCombine,
        editOfTerminal: editOfTerminalFrom(
          synthesizedCombination,
          synthesizedCombination.synthesized
        ),
      }),
      savedAsNew: [],
    })
  )
}

/** The literal `fileSetRecord`'s record is saved as new under. */
const literalOf = ({ resource, provisionalId }: FileSetRecord.Type): string =>
  `${resource.resourceType}/${provisionalId.id}`

/** The `subject` each result and fill of `written` is on, by its key identifier's value. */
const subjectsIn = (written: readonly FhirResourceWithId[]): readonly (readonly unknown[])[] =>
  written.flatMap((resource) =>
    resource.resourceType === 'Observation' || resource.resourceType === 'MedicationDispense'
      ? [[resource.identifier[0]?.value, resource.subject?.reference ?? null]]
      : []
  )

describe('A person a file only names', () => {
  const labTyra = personIn('lab.pdf', { birthDate: BORN, healthCard: '1234' })
  /** The Patient an image's result names by the card number, whom the image's file holds no record of. */
  const impliedNadia = fileSetRecordOf(
    detached({
      resourceType: 'Patient',
      identifier: [{ system: HEALTH_CARD, value: '1234' }],
      name: [{ family: 'Okafor', given: ['Nadia'] }],
    }),
    'image.dcm',
    'image.dcm',
    { isImplied: true }
  )
  const imageResult = resultByHealthCard('image-a1c', 'image.dcm')
  const people = [labTyra, impliedNadia]

  it('should be written with their results when kept separate from the one another file holds under their number', () => {
    // Arrange
    const plan = keptSeparate(planOf([...people, imageResult]), people)

    // Act
    const written = writtenBy(plan)

    // Assert
    expect({ labels: labelsOf(plan, people), subjects: subjectsIn(written) }).toEqual({
      labels: ['Create', 'Create'],
      subjects: [['image-a1c', literalOf(impliedNadia)]],
    })
  })

  it('should have their results on the one record when said to be the one another file holds', () => {
    // Arrange
    const plan = saidToBeOne(planOf([...people, imageResult]), people)

    // Act
    const written = writtenBy(plan)

    // Assert
    expect({ labels: labelsOf(plan, people), subjects: subjectsIn(written) }).toEqual({
      labels: ['Create', 'CombinedIntoNewRecord'],
      subjects: [['image-a1c', literalOf(labTyra)]],
    })
  })

  it('should not be asked about when no record of the import names them', () => {
    expect(SamePersonQuestion.questionsOf(planOf(people))).toEqual([])
  })
})

describe('A fill whose person is not added', () => {
  it('should not go to another person who shares their number', () => {
    // Arrange — the lab's file holds the fill, which names nobody, and its own Patient; the clinic's the prescription and the person it is for
    const clinicTyra = personIn('clinic.har', { birthDate: BORN, healthCard: '1234' })
    const labTyra = personIn('lab.pdf', { birthDate: BORN, healthCard: '1234' })
    const prescription = fileSetRecordOf(
      detached({
        resourceType: 'MedicationRequest',
        identifier: [{ system: SOURCE, value: 'rx-1' }],
        status: 'active',
        intent: 'order',
        medicationCodeableConcept: { text: 'Metformin' },
        subject: byCard,
      }),
      'rx-1',
      'clinic.har'
    )
    const fill = fileSetRecordOf(
      detached({
        resourceType: 'MedicationDispense',
        identifier: [{ system: SOURCE, value: 'fill-1' }],
        status: 'completed',
        medicationCodeableConcept: { text: 'Metformin' },
        authorizingPrescription: [
          { type: 'MedicationRequest', identifier: { system: SOURCE, value: 'rx-1' } },
        ],
      }),
      'fill-1',
      'lab.pdf'
    )
    const separate = keptSeparate(planOf([clinicTyra, labTyra, prescription, fill]), [
      clinicTyra,
      labTyra,
    ])

    // Act
    const subjects = [
      separate,
      ImportPlan.choose(separate, [keyOf(clinicTyra)], RecordChoice.DontAdd()),
    ].map((plan) => subjectsIn(writtenBy(plan)))

    // Assert
    expect(subjects).toEqual([[['fill-1', literalOf(clinicTyra)]], [['fill-1', null]]])
  })
})

describe('A reference a combination copies', () => {
  const DOCTORS = 'https://clinic.example/doctor'
  const doctorSeven = (fileName: string, family: string): FileSetRecord.Type =>
    fileSetRecordOf(
      detached({
        resourceType: 'Practitioner',
        identifier: [
          { system: SOURCE, value: `doctor-in-${fileName}` },
          { system: DOCTORS, value: '7' },
        ],
        name: [{ family, given: ['Dee'] }],
      }),
      `doctor-in-${fileName}`,
      fileName
    )
  const zed = doctorSeven('a.har', 'Zed')
  const young = doctorSeven('b.har', 'Young')
  const generalPractitioner = [
    { type: 'Practitioner', identifier: { system: DOCTORS, value: '7' } },
  ]
  const tyraIn = (fileName: string, fields: WrittenPerson['fields'] = {}): FileSetRecord.Type =>
    personIn(fileName, { birthDate: BORN, healthCard: '1234', fields })
  const generalPractitionersOf = (plan: ImportPlan.Type): readonly unknown[] =>
    writtenBy(plan).flatMap((resource) =>
      resource.resourceType === 'Patient'
        ? resource.generalPractitioner.map(({ reference }) => reference)
        : []
    )

  it('should name the record its own file means, not the kept record’s file’s', () => {
    // Arrange
    const people = [tyraIn('a.har'), tyraIn('b.har', { generalPractitioner })]
    const plan = saidToBeOne(keptSeparate(planOf([...people, zed, young]), [zed, young]), people)

    // Act & Assert
    expect(generalPractitionersOf(plan)).toEqual([literalOf(young)])
  })

  it('should be set aside as its own record states it, without the literal a copy gains', () => {
    // Arrange — both name an organization by one number, each file its own
    const organization = (fileName: string): FileSetRecord.Type =>
      fileSetRecordOf(
        detached({
          resourceType: 'Organization',
          identifier: [
            { system: SOURCE, value: `org-in-${fileName}` },
            { system: DOCTORS, value: '9' },
          ],
        }),
        `org-in-${fileName}`,
        fileName
      )
    const managingOrganization = {
      type: 'Organization',
      identifier: { system: DOCTORS, value: '9' },
    }
    const people = [
      tyraIn('a.har', { managingOrganization }),
      tyraIn('b.har', { managingOrganization }),
    ]
    const plan = planOf([...people, organization('a.har'), organization('b.har')])

    // Act
    const { valuesSetAside } = Either.getOrThrow(
      synthesizedCombinationOf(plan, Option.getOrThrow(recordsToCombineOf(plan, people.map(keyOf))))
    )

    // Assert
    expect(valuesSetAside.map(({ field, value }) => ({ field, value }))).toEqual([
      {
        field: 'managingOrganization',
        value: { type: 'Organization', identifier: { system: DOCTORS, value: '9' } },
      },
    ])
  })

  it('should stay unlinked when its own file does not say whom it means, though the kept record’s would', () => {
    // Arrange — c.har holds no doctor
    const people = [tyraIn('a.har'), tyraIn('c.har', { generalPractitioner })]
    const plan = saidToBeOne(keptSeparate(planOf([...people, zed, young]), [zed, young]), people)

    // Act & Assert
    expect(generalPractitionersOf(plan)).toEqual([null])
  })

  it('should stay unlinked when its own file does not say whom it means, though the kept record’s file holds one by the same number', () => {
    // Arrange — c.har holds no doctor; the kept record's a.har holds Zed and names him by the number
    const naming = (display: string): object => [{ ...generalPractitioner[0], display }]
    const youngInD = doctorSeven('d.har', 'Young')
    const people = [
      tyraIn('a.har', { generalPractitioner: naming('Dr Zed') }),
      tyraIn('c.har', { generalPractitioner: naming('Dr Young') }),
    ]
    const plan = saidToBeOne(
      keptSeparate(planOf([...people, zed, youngInD]), [zed, youngInD]),
      people
    )

    // Act & Assert
    expect(generalPractitionersOf(plan)).toEqual([literalOf(zed), null])
  })
})

describe('One person, of whom one record has an uncertain server match', () => {
  const storedTyra = stored({ resourceType: 'Patient', id: 'p-1' })
  const uncertain = personIn('uncertain.har', { birthDate: BORN, healthCard: '1234' })
  const other = personIn('other.har', { birthDate: BORN, healthCard: '1234' })
  const server = serverHolding([[keyOf(uncertain), fuzzyMatches([storedTyra, 'possible'])]])

  it.each([
    { order: 'first', people: [uncertain, other] },
    { order: 'last', people: [other, uncertain] },
  ])('should still be asked about when it is the $order record', ({ people }) => {
    // Act
    const plan = saidToBeOne(planOf(people, server), people)

    // Assert
    expect({
      keysToDecide: ImportPlan.keysToDecide(plan),
      stillAskedWhoTheyAre: SamePersonQuestion.questionsOf(plan).flatMap((question) =>
        SamePersonQuestion.stillUndecidedOf(plan, question).map(RecordDesignation.designationOf)
      ),
    }).toEqual({ keysToDecide: people.slice(0, 1).map(keyOf), stillAskedWhoTheyAre: [] })
  })

  it.each([
    { order: 'first', people: [uncertain, other] },
    { order: 'last', people: [other, uncertain] },
  ])(
    'should be offered that server record where they are asked about, when it is the $order record’s, and all go into it once picked',
    ({ people }) => {
      // Arrange
      const plan = saidToBeOne(planOf(people, server), people)
      const [asked] = ImportPlan.keysToDecide(plan)
      if (asked === undefined) throw new Error('They are still asked about')

      // Act
      const offered = possibleMergesOfRecord(possibleMergesOf(plan), asked)
      const picked = Option.getOrThrow(chooseExisting(plan, asked, storedTyra))

      // Assert
      expect({
        offered: offered.map(({ existing }) => existing.id),
        labels: labelsOf(picked, people),
      }).toEqual({ offered: ['p-1'], labels: ['Update', 'Update'] })
    }
  )

  it.each([
    { order: 'first', people: [uncertain, other] },
    { order: 'last', people: [other, uncertain] },
  ])('should all go where that record was sent, when it is the $order record', ({ people }) => {
    // Arrange
    const sent = Option.getOrThrow(
      chooseExisting(planOf(people, server), keyOf(uncertain), storedTyra)
    )

    // Act & Assert
    expect(labelsOf(saidToBeOne(sent, people), people)).toEqual(['Update', 'Update'])
  })

  it('should be refused when two of the records were sent to two server records', () => {
    // Arrange
    const people = [uncertain, other]
    const plan = [storedTyra, { ...storedTyra, id: 'p-2' }].reduce(
      (soFar, existing, index) =>
        ImportPlan.choose(
          soFar,
          people.slice(index, index + 1).map(keyOf),
          RecordChoice.mergeTakingNoField(existing)
        ),
      planOf(people, server)
    )

    // Act
    const answered = applySamePersonAnswer(plan, {
      combination: Option.some({
        terminal: keyOf(uncertain),
        otherConstituents: [keyOf(other)],
        editOfTerminal: Option.none(),
      }),
      savedAsNew: [],
    })

    // Assert
    expect(answered).toEqual(
      Either.left(CombineRefusal.GoesToExistingRecord({ record: keyOf(other) }))
    )
  })
})

describe('A record of an uncertain server match combined by hand into one already decided', () => {
  const storedTyra = stored({ resourceType: 'Patient', id: 'p-1' })
  const uncertain = personIn('uncertain.har', { birthDate: BORN, healthCard: '1234' })
  const decided = personIn('decided.har', { birthDate: BORN, healthCard: '1234' })
  const people = [decided, uncertain]
  const server = serverHolding([[keyOf(uncertain), fuzzyMatches([storedTyra, 'possible'])]])
  const combinedByHand = (plan: ImportPlan.Type): ImportPlan.Type =>
    Either.getOrThrow(
      combineIncomingRecords(plan, {
        terminal: keyOf(decided),
        otherConstituents: [keyOf(uncertain)],
        editOfTerminal: Option.none(),
      })
    )

  it('should ask which server record they are, as an answer does, when the kept record was saved as new', () => {
    // Arrange
    const savedAsNew = ImportPlan.choose(
      planOf(people, server),
      [keyOf(decided)],
      RecordChoice.SaveAsNewRecord()
    )

    // Act
    const asked = [combinedByHand(savedAsNew), saidToBeOne(savedAsNew, people)].map(
      ImportPlan.keysToDecide
    )

    // Assert
    expect(asked).toEqual([[keyOf(decided)], [keyOf(decided)]])
  })

  it('should take them all to the server record the kept record was sent to', () => {
    // Arrange
    const sent = Option.getOrThrow(
      chooseExisting(planOf(people, server), keyOf(decided), storedTyra)
    )

    // Act
    const plan = combinedByHand(sent)

    // Assert
    expect(labelsOf(plan, people)).toEqual(['Update', 'Update'])
  })

  it('should add neither when the kept record was not to be added', () => {
    // Arrange
    const notAdding = ImportPlan.choose(
      planOf(people, server),
      [keyOf(decided)],
      RecordChoice.DontAdd()
    )

    // Act
    const plan = combinedByHand(notAdding)

    // Assert
    expect({
      chosen: Option.flatMap(ImportPlan.get(plan, keyOf(decided)), ({ chosen }) => chosen),
      keysToDecide: ImportPlan.keysToDecide(plan),
    }).toEqual({ chosen: Option.some(RecordChoice.DontAdd()), keysToDecide: [] })
  })
})

describe('One person, of whom one record was not to be added', () => {
  it.each([0, 1])('should be saved as new, whichever record it was (%i)', (index) => {
    // Arrange
    const people = [
      personIn('a.har', { birthDate: BORN, healthCard: '1234' }),
      personIn('b.har', { birthDate: BORN, healthCard: '1234' }),
    ]
    const notAdding = ImportPlan.choose(
      planOf(people),
      people.slice(index, index + 1).map(keyOf),
      RecordChoice.DontAdd()
    )

    // Act
    const plan = saidToBeOne(notAdding, people)

    // Assert
    expect(labelsOf(plan, people)).toEqual(['Create', 'CombinedIntoNewRecord'])
  })
})

describe('SamePersonQuestion.referrersLeftUnlinkedOf', () => {
  it('should give the records of a file that holds neither person, who name one by the number both have, while they are not one record', () => {
    // Arrange
    const people = [
      personIn('a.har', { birthDate: BORN, healthCard: '1234' }),
      personIn('b.har', { birthDate: BORN, healthCard: '1234' }),
    ]
    const results = [
      resultByHealthCard('a-a1c', 'a.har'),
      resultByHealthCard('pharmacy-a1c', 'pharmacy.har'),
      resultByHealthCard('not-added', 'pharmacy.har'),
    ]
    const asked = ImportPlan.choose(
      planOf([...people, ...results]),
      results.slice(2).map(keyOf),
      RecordChoice.DontAdd()
    )

    // Act
    const left = [asked, keptSeparate(asked, people), saidToBeOne(asked, people)].map((plan) =>
      SamePersonQuestion.questionsOf(plan).map((question) =>
        SamePersonQuestion.referrersLeftUnlinkedOf(plan, question).map(
          RecordDesignation.designationOf
        )
      )
    )

    // Assert
    expect(left).toEqual([[['pharmacy-a1c']], [['pharmacy-a1c']], [[]]])
  })
})

describe('A question reopened by a reset', () => {
  const people = [
    personIn('a.har', { birthDate: BORN, healthCard: '1234' }),
    personIn('b.har', {
      birthDate: BORN,
      healthCard: '1234',
      fields: { gender: 'female' },
    }),
  ]
  const [first, second] = people
  const reopened = (): ImportPlan.Type =>
    ImportPlan.reset(saidToBeOne(planOf(people), people), people.slice(0, 1).map(keyOf))

  it('should ask about every record of it again, as one decision', () => {
    // Arrange
    const plan = reopened()

    // Act
    const [question] = SamePersonQuestion.questionsOf(plan)

    // Assert
    expect({
      asked:
        question === undefined
          ? []
          : SamePersonQuestion.stillUndecidedOf(plan, question).map(keyOf),
      decisions: ImportPlan.keysToDecide(plan).length,
    }).toEqual({ asked: people.map(keyOf), decisions: 1 })
  })

  it('should keep them separate when answered so, each with what its own file says alone', () => {
    // Act
    const written = writtenBy(keptSeparate(reopened(), people))

    // Assert
    expect(
      written.map((resource) => [
        resource.id,
        resource.resourceType === 'Patient' ? resource.gender : null,
      ])
    ).toEqual([
      [first?.provisionalId.id, null],
      [second?.provisionalId.id, 'female'],
    ])
  })
})

describe('An answer that says two things of one record', () => {
  it('should be refused', () => {
    // Arrange
    const people = [
      personIn('a.har', { birthDate: BORN, healthCard: '1234' }),
      personIn('b.har', { birthDate: BORN, healthCard: '1234' }),
    ]
    const plan = planOf(people)
    const recordsToCombine = Option.getOrThrow(recordsToCombineOf(plan, people.map(keyOf)))

    // Act
    const answered = applySamePersonAnswer(plan, {
      combination: Option.some({ ...recordsToCombine, editOfTerminal: Option.none() }),
      savedAsNew: people.slice(1).map(keyOf),
    })

    // Assert
    expect(Either.isLeft(answered)).toBe(true)
  })
})
