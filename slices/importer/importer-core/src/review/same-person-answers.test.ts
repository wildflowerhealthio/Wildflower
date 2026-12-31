import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Either, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  type FileSetRecord,
  ImportPlan,
  type PlanEntry,
  RecordChoice,
  RecordDesignation,
  type RecordKey,
  RecordKeyed,
  SamePersonQuestion,
} from '../domain/index.ts'
import { labelsOf, writtenBy } from '../testing/combined-records.test-helpers.ts'
import {
  detached,
  exactMatches,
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
import { answerRefusalOf, applySamePersonAnswer, OnePerson } from './apply-same-person-answer.ts'
import { chooseExisting } from './choose-existing.ts'
import {
  combineIncomingRecords,
  CombineRefusal,
  recordsToCombineOf,
} from './combine-incoming-records.ts'
import { editOfTerminalFrom, synthesizedCombinationOf } from './synthesize-combined-resource.ts'
import {
  isTakenBackWithAnswersTo,
  takeBackSamePersonAnswer,
} from './take-back-same-person-answer.ts'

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
    applySamePersonAnswer(plan, { onePerson: Option.none(), savedAsNew: people.map(keyOf) })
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
      onePerson: Option.some(
        OnePerson.CombinedAsNew({
          ...recordsToCombine,
          editOfTerminal: editOfTerminalFrom(
            synthesizedCombination,
            synthesizedCombination.synthesized
          ),
        })
      ),
      savedAsNew: [],
    })
  )
}

/** `plan` with `people` said to be one person, who goes into `existing`. */
const saidToBeIn = (
  plan: ImportPlan.Type,
  people: readonly [FileSetRecord.Type, ...FileSetRecord.Type[]],
  existing: FhirResourceWithId
): ImportPlan.Type =>
  Either.getOrThrow(
    applySamePersonAnswer(plan, {
      onePerson: Option.some(
        OnePerson.IntoExistingRecord({ records: Arr.map(people, keyOf), existing })
      ),
      savedAsNew: [],
    })
  )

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

  it.each([
    { kept: 'a.har’s', files: ['a.har', 'c.har'] },
    { kept: 'c.har’s', files: ['c.har', 'a.har'] },
  ])(
    'should be held once, linked as the file that says whom it means states it, when both hold it and $kept record is kept',
    ({ files }) => {
      // Arrange — c.har holds no doctor; a.har holds Zed; both Patients hold the very same reference
      const naming = [{ ...generalPractitioner[0], display: 'Dr Dee' }]
      const people = files.map((fileName) => tyraIn(fileName, { generalPractitioner: naming }))
      const plan = saidToBeOne(keptSeparate(planOf([...people, zed, young]), [zed, young]), people)

      // Act & Assert
      expect(generalPractitionersOf(plan)).toEqual([literalOf(zed)])
    }
  )
})

describe('One person, of whom one record has an uncertain server match', () => {
  const storedTyra = stored({ resourceType: 'Patient', id: 'p-1' })
  const uncertain = personIn('uncertain.har', { birthDate: BORN, healthCard: '1234' })
  const other = personIn('other.har', { birthDate: BORN, healthCard: '1234' })
  const server = serverHolding([[keyOf(uncertain), fuzzyMatches([storedTyra, 'possible'])]])

  it.each([
    { order: 'first', people: [uncertain, other] },
    { order: 'last', people: [other, uncertain] },
  ])(
    'should be saved as new with nothing left to decide when combined, when it is the $order record',
    ({ people }) => {
      // Act
      const plan = saidToBeOne(planOf(people, server), people)

      // Assert
      expect({
        keysToDecide: ImportPlan.keysToDecide(plan),
        labels: labelsOf(plan, people),
      }).toEqual({ keysToDecide: [], labels: ['Create', 'CombinedIntoNewRecord'] })
    }
  )

  it.each([
    { order: 'first', people: [uncertain, other] },
    { order: 'last', people: [other, uncertain] },
  ])(
    'should be offered that server record by the question, when it is the $order record’s, and all go into it when the answer says so',
    ({ people }) => {
      // Arrange
      const plan = planOf(people, server)
      const [first, ...rest] = people
      if (first === undefined) throw new Error('Two people are asked about')

      // Act
      const offered = SamePersonQuestion.questionsOf(plan).map(({ existingRecordsOffered }) =>
        existingRecordsOffered.map(({ id }) => id)
      )
      const answered = saidToBeIn(plan, [first, ...rest], storedTyra)

      // Assert
      expect({
        offered,
        labels: labelsOf(answered, people),
        keysToDecide: ImportPlan.keysToDecide(answered),
      }).toEqual({ offered: [['p-1']], labels: ['Update', 'Update'], keysToDecide: [] })
    }
  )

  it.each([
    { order: 'first', people: [uncertain, other] },
    { order: 'last', people: [other, uncertain] },
  ])(
    'should be saved as new when combined, though that record was sent to the server record before, when it is the $order record',
    ({ people }) => {
      // Arrange
      const sent = Option.getOrThrow(
        chooseExisting(planOf(people, server), keyOf(uncertain), storedTyra)
      )

      // Act & Assert
      expect(labelsOf(saidToBeOne(sent, people), people)).toEqual([
        'Create',
        'CombinedIntoNewRecord',
      ])
    }
  )

  it('should all go into the server record the answer names, whatever two of them were sent to before', () => {
    // Arrange
    const people = [uncertain, other] as const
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
    const answered = saidToBeIn(plan, people, storedTyra)

    // Assert
    expect(
      people.map((person) =>
        Option.flatMap(ImportPlan.get(answered, keyOf(person)), (entry) =>
          ImportPlan.idIfAdded(answered, entry)
        )
      )
    ).toEqual([Option.some('p-1'), Option.some('p-1')])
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

  it('should ask which server record they are when the kept record was saved as new, where an answer saves them as new', () => {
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
    expect(asked).toEqual([[keyOf(decided)], []])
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

describe('One person combined as new, with a record the question does not ask about combined in by hand', () => {
  it('should be asked which server record they are when the server may hold that record, though the question offered another', () => {
    // Arrange — the server may hold the clinic's Tyra as p-1 and Nadia, whom the question does not ask about, as p-9
    const clinicTyra = personIn('clinic.har', { birthDate: BORN, healthCard: '1234' })
    const labTyra = personIn('lab.pdf', { birthDate: BORN, healthCard: '1234' })
    const nadia = personIn('nadia.har', { family: 'Okafor', given: ['Nadia'], birthDate: BORN })
    const plan = planOf(
      [clinicTyra, labTyra, nadia],
      serverHolding([
        [
          keyOf(clinicTyra),
          fuzzyMatches([stored({ resourceType: 'Patient', id: 'p-1' }), 'possible']),
        ],
        [keyOf(nadia), fuzzyMatches([stored({ resourceType: 'Patient', id: 'p-9' }), 'possible'])],
      ])
    )
    const nadiaCombinedByHand = Either.getOrThrow(
      combineIncomingRecords(plan, {
        terminal: keyOf(clinicTyra),
        otherConstituents: [keyOf(nadia)],
        editOfTerminal: Option.none(),
      })
    )

    // Act
    const answered = saidToBeOne(nadiaCombinedByHand, [clinicTyra, labTyra])

    // Assert
    expect({
      offered: SamePersonQuestion.questionsOf(plan).map(({ existingRecordsOffered }) =>
        existingRecordsOffered.map(({ id }) => id)
      ),
      chosen: Option.flatMap(ImportPlan.get(answered, keyOf(clinicTyra)), ({ chosen }) => chosen),
      keysToDecide: ImportPlan.keysToDecide(answered),
    }).toEqual({ offered: [['p-1']], chosen: Option.none(), keysToDecide: [keyOf(clinicTyra)] })
  })
})

describe('SamePersonQuestion.existingRecordsStillOfferedOf', () => {
  const storedTyra = stored({ resourceType: 'Patient', id: 'p-1' })
  const storedTyraToo = stored({ resourceType: 'Patient', id: 'p-2' })
  const clinicTyra = personIn('clinic.har', { birthDate: BORN, healthCard: '1234' })
  const walkInTyra = personIn('walk-in.har', { birthDate: BORN, healthCard: '1234' })
  const dentistTyra = personIn('dentist.har', { birthDate: BORN, healthCard: '1234' })
  /** The import: the server may hold the clinic's Tyra as p-1 and the walk-in clinic's as p-2. */
  const asked = planOf(
    [clinicTyra, walkInTyra, dentistTyra],
    serverHolding([
      [keyOf(clinicTyra), fuzzyMatches([storedTyra, 'possible'])],
      [keyOf(walkInTyra), fuzzyMatches([storedTyraToo, 'possible'])],
    ])
  )

  it.each([
    { decided: 'nothing decided', plan: () => asked, offered: ['p-1', 'p-2'] },
    {
      decided: 'the clinic’s Tyra saved as new on its own card',
      plan: () => ImportPlan.choose(asked, [keyOf(clinicTyra)], RecordChoice.SaveAsNewRecord()),
      offered: ['p-2'],
    },
    {
      decided: 'both saved as new on their own cards',
      plan: () =>
        ImportPlan.choose(
          asked,
          [keyOf(clinicTyra), keyOf(walkInTyra)],
          RecordChoice.SaveAsNewRecord()
        ),
      offered: [],
    },
    {
      decided: 'the walk-in clinic’s Tyra sent to p-1 on its own card',
      plan: () => Option.getOrThrow(chooseExisting(asked, keyOf(walkInTyra), storedTyra)),
      offered: ['p-1'],
    },
    {
      decided: 'the clinic’s Tyra sent to p-2 on its own card',
      plan: () => Option.getOrThrow(chooseExisting(asked, keyOf(clinicTyra), storedTyraToo)),
      offered: ['p-2'],
    },
  ])(
    'should offer the server records a record still asked about may be, or one already goes into, in the question’s order, with $decided',
    ({ plan, offered }) => {
      // Arrange
      const asChosen = plan()
      const question = Option.getOrThrow(Arr.head(SamePersonQuestion.questionsOf(asChosen)))

      // Act
      const stillOffered = SamePersonQuestion.existingRecordsStillOfferedOf(asChosen, question)

      // Assert
      expect({
        offeredAtFirst: question.existingRecordsOffered.map(({ id }) => id),
        stillOffered: stillOffered.map(({ id }) => id),
      }).toEqual({ offeredAtFirst: ['p-1', 'p-2'], stillOffered: offered })
    }
  )

  it('should offer the server record a record goes into by its identifier', () => {
    // Arrange — the server holds the dentist's Tyra under her card number
    const plan = planOf(
      [clinicTyra, walkInTyra, dentistTyra],
      serverHolding([
        [keyOf(clinicTyra), fuzzyMatches([storedTyra, 'possible'])],
        [keyOf(dentistTyra), exactMatches(storedTyraToo)],
      ])
    )
    const question = Option.getOrThrow(Arr.head(SamePersonQuestion.questionsOf(plan)))

    // Act
    const stillOffered = SamePersonQuestion.existingRecordsStillOfferedOf(plan, question)

    // Assert
    expect(stillOffered.map(({ id }) => id)).toEqual(['p-1', 'p-2'])
  })
})

describe('One person combined as new, with a record of the question decided on its own card combined in by hand', () => {
  const storedTyra = stored({ resourceType: 'Patient', id: 'p-1' })
  const clinicTyra = personIn('clinic.har', { birthDate: BORN, healthCard: '1234' })
  const walkInTyra = personIn('walk-in.har', { birthDate: BORN, healthCard: '1234' })
  const labTyra = personIn('lab.pdf', { birthDate: BORN, healthCard: '1234' })

  /** The import, the server holding `walkInMayBe` for the walk-in clinic's Tyra, with her combined by hand into the clinic's. */
  const walkInCombinedByHand = (walkInMayBe: FhirResourceWithId): ImportPlan.Type =>
    Either.getOrThrow(
      combineIncomingRecords(
        planOf(
          [clinicTyra, walkInTyra, labTyra],
          serverHolding([
            [keyOf(clinicTyra), fuzzyMatches([storedTyra, 'possible'])],
            [keyOf(walkInTyra), fuzzyMatches([walkInMayBe, 'possible'])],
          ])
        ),
        {
          terminal: keyOf(clinicTyra),
          otherConstituents: [keyOf(walkInTyra)],
          editOfTerminal: Option.none(),
        }
      )
    )

  it.each([
    {
      walkInMayBe: stored({ resourceType: 'Patient', id: 'p-2' }),
      asked:
        'be asked which server record they are, when it may be one the question no longer offered',
      chosen: Option.none(),
      keysToDecide: [keyOf(clinicTyra)],
    },
    {
      walkInMayBe: storedTyra,
      asked: 'be saved as new, when it may be only one the question offered',
      chosen: Option.some(RecordChoice.SaveAsNewRecord()),
      keysToDecide: [],
    },
  ])('should $asked', ({ walkInMayBe, chosen: expectedChoice, keysToDecide }) => {
    // Arrange
    const plan = walkInCombinedByHand(walkInMayBe)

    // Act
    const answered = saidToBeOne(plan, [clinicTyra, labTyra])

    // Assert
    expect({
      chosen: Option.flatMap(ImportPlan.get(answered, keyOf(clinicTyra)), ({ chosen }) => chosen),
      keysToDecide: ImportPlan.keysToDecide(answered),
    }).toEqual({ chosen: expectedChoice, keysToDecide })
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
    ] as const
    const plan = planOf(people)
    const recordsToCombine = Option.getOrThrow(recordsToCombineOf(plan, people.map(keyOf)))

    // Act
    const answered = applySamePersonAnswer(plan, {
      onePerson: Option.some(
        OnePerson.CombinedAsNew({ ...recordsToCombine, editOfTerminal: Option.none() })
      ),
      savedAsNew: people.slice(1).map(keyOf),
    })

    // Assert
    expect(answered).toEqual(
      Either.left(CombineRefusal.UndefinedForConstituents({ record: keyOf(people[1]) }))
    )
  })
})

describe('An answer into an existing record', () => {
  const storedTyra = stored({ resourceType: 'Patient', id: 'p-1' })
  const clinicTyra = personIn('clinic.har', { birthDate: BORN, healthCard: '1234' })
  const labTyra = personIn('lab.pdf', { birthDate: BORN, healthCard: '1234' })
  const imageTyra = personIn('image.dcm', { birthDate: BORN, healthCard: '1234' })
  const people = [clinicTyra, labTyra, imageTyra]

  it('should put every record said to be one person into it in one step, and save those left out as new', () => {
    // Arrange
    const plan = planOf(
      people,
      serverHolding([[keyOf(clinicTyra), fuzzyMatches([storedTyra, 'possible'])]])
    )

    // Act
    const answered = applySamePersonAnswer(plan, {
      onePerson: Option.some(
        OnePerson.IntoExistingRecord({
          records: [keyOf(clinicTyra), keyOf(labTyra)],
          existing: storedTyra,
        })
      ),
      savedAsNew: [keyOf(imageTyra)],
    })

    // Assert
    expect(
      Either.map(answered, (answeredPlan) => ({
        labels: labelsOf(answeredPlan, people),
        keysToDecide: ImportPlan.keysToDecide(answeredPlan),
      }))
    ).toEqual(Either.right({ labels: ['Update', 'Update', 'Create'], keysToDecide: [] }))
  })

  it('should be refused, changing nothing, for a record that goes to its own server record by identifier', () => {
    // Arrange — the server holds the clinic's Tyra by identifier
    const plan = planOf(people, serverHolding([[keyOf(clinicTyra), exactMatches(storedTyra)]]))
    const answer = {
      onePerson: Option.some(
        OnePerson.IntoExistingRecord({
          records: [keyOf(clinicTyra), keyOf(labTyra)],
          existing: storedTyra,
        })
      ),
      savedAsNew: [],
    }

    // Act
    const refusals = [
      answerRefusalOf(plan, answer),
      Either.getLeft(applySamePersonAnswer(plan, answer)),
    ]

    // Assert
    expect(refusals).toEqual(
      Arr.replicate(
        Option.some(CombineRefusal.GoesToExistingRecord({ record: keyOf(clinicTyra) })),
        2
      )
    )
  })

  it('should take the records already in it by identifier there with the others', () => {
    // Arrange — the server holds the clinic's Tyra by identifier
    const plan = planOf(people, serverHolding([[keyOf(clinicTyra), exactMatches(storedTyra)]]))
    const [question] = SamePersonQuestion.questionsOf(plan)

    // Act
    const answered = saidToBeIn(plan, [labTyra, imageTyra], storedTyra)

    // Assert
    expect({
      offered: question?.existingRecordsOffered.map(({ id }) => id),
      labels: labelsOf(answered, people),
    }).toEqual({ offered: ['p-1'], labels: ['Update', 'Update', 'Update'] })
  })
})

describe('answerRefusalOf', () => {
  const storedTyra = stored({ resourceType: 'Patient', id: 'p-1' })
  const clinicTyra = personIn('clinic.har', { birthDate: BORN, healthCard: '1234' })
  const labTyra = personIn('lab.pdf', { birthDate: BORN, healthCard: '1234' })
  const imageTyra = personIn('image.dcm', { birthDate: BORN, healthCard: '1234' })
  const plan = planOf(
    [clinicTyra, labTyra, imageTyra],
    serverHolding([[keyOf(clinicTyra), exactMatches(storedTyra)]])
  )
  const combining = (
    terminal: FileSetRecord.Type,
    other: FileSetRecord.Type
  ): Option.Option<OnePerson> =>
    Option.some(
      OnePerson.CombinedAsNew({
        terminal: keyOf(terminal),
        otherConstituents: [keyOf(other)],
        editOfTerminal: Option.none(),
      })
    )

  it.each([
    {
      answer: 'combining a record that goes to its server record by identifier',
      onePerson: combining(clinicTyra, labTyra),
      savedAsNew: [],
      refusal: Option.some(CombineRefusal.GoesToExistingRecord({ record: keyOf(clinicTyra) })),
    },
    {
      answer: 'combining a record also saved as new',
      onePerson: combining(labTyra, imageTyra),
      savedAsNew: [keyOf(imageTyra)],
      refusal: Option.some(CombineRefusal.UndefinedForConstituents({ record: keyOf(imageTyra) })),
    },
    {
      answer: 'combining two records it asks about',
      onePerson: combining(labTyra, imageTyra),
      savedAsNew: [],
      refusal: Option.none(),
    },
    {
      answer: 'keeping them separate',
      onePerson: Option.none(),
      savedAsNew: [keyOf(labTyra), keyOf(imageTyra)],
      refusal: Option.none(),
    },
  ])(
    'should say why applying the answer refuses it, as it does, for $answer',
    ({ onePerson, savedAsNew, refusal }) => {
      // Act
      const refusals = [
        answerRefusalOf(plan, { onePerson, savedAsNew }),
        Either.getLeft(applySamePersonAnswer(plan, { onePerson, savedAsNew })),
      ]

      // Assert
      expect(refusals).toEqual([refusal, refusal])
    }
  )
})

describe('An answer taken back', () => {
  const storedTyra = stored({ resourceType: 'Patient', id: 'p-1' })
  const clinicTyra = personIn('clinic.har', { birthDate: BORN, healthCard: '1234' })
  const labTyra = personIn('lab.pdf', { birthDate: BORN, healthCard: '1234' })
  const imageTyra = personIn('image.dcm', { birthDate: BORN, healthCard: '1234' })
  const people = [clinicTyra, labTyra, imageTyra] as const
  /** The import: the server may hold the clinic's Tyra, by name. */
  const asked = planOf(
    people,
    serverHolding([[keyOf(clinicTyra), fuzzyMatches([storedTyra, 'possible'])]])
  )

  /** What a plan asks of the question, and what each of `people` has. */
  interface AskedOfQuestion {
    readonly stillAsked: readonly string[]
    readonly tickedAtFirst: readonly RecordKey.Type[]
    readonly choicesAndEdits: readonly Option.Option<Pick<PlanEntry.Type, 'chosen' | 'edit'>>[]
  }

  /** What `plan` asks of the question, and what each of `people` has. */
  const askedIn = (plan: ImportPlan.Type): AskedOfQuestion => {
    const [question] = SamePersonQuestion.questionsOf(plan)
    const stillAsked =
      question === undefined ? [] : SamePersonQuestion.stillAskedAboutOf(plan, question)
    return {
      stillAsked: stillAsked.map(({ entry }) => RecordDesignation.designationOf(entry)),
      tickedAtFirst: SamePersonQuestion.tickedAtFirstOf(stillAsked),
      choicesAndEdits: people.map((person) =>
        Option.map(ImportPlan.get(plan, keyOf(person)), ({ chosen, edit }) => ({ chosen, edit }))
      ),
    }
  }

  /** `plan` with its one question's answer taken back. */
  const takenBack = (plan: ImportPlan.Type): ImportPlan.Type =>
    takeBackSamePersonAnswer(
      plan,
      Option.getOrThrow(Arr.head(SamePersonQuestion.questionsOf(plan)))
    )

  it.each([
    { answer: 'combined as new', answered: () => saidToBeOne(asked, people) },
    {
      answer: 'put into an existing record',
      answered: () => saidToBeIn(asked, people, storedTyra),
    },
    { answer: 'kept separate', answered: () => keptSeparate(asked, [labTyra, imageTyra]) },
  ])('should ask the question again as before it was $answer', ({ answered }) => {
    // Arrange
    const answeredPlan = answered()

    // Act
    const [before, afterAnswer, afterTakingBack] = [
      asked,
      answeredPlan,
      takenBack(answeredPlan),
    ].map(askedIn)

    // Assert
    expect({
      isLabDecided: afterAnswer.choicesAndEdits[1]?.pipe(
        Option.exists(({ chosen }) => Option.isSome(chosen))
      ),
      afterTakingBack,
    }).toEqual({
      isLabDecided: true,
      afterTakingBack: before,
    })
  })

  it('should leave a record decided on its own card and never ticked as it was decided', () => {
    // Arrange — the clinic's Tyra saved as new on its own card, then the others combined
    const decidedAlone = ImportPlan.choose(
      asked,
      [keyOf(clinicTyra)],
      RecordChoice.SaveAsNewRecord()
    )
    const answered = saidToBeOne(decidedAlone, [labTyra, imageTyra])

    // Act
    const plan = takenBack(answered)

    // Assert
    expect(
      people.map((person) =>
        Option.flatMap(ImportPlan.get(plan, keyOf(person)), ({ chosen }) => chosen)
      )
    ).toEqual([Option.some(RecordChoice.SaveAsNewRecord()), Option.none(), Option.none()])
  })

  /** The choice each of `people` has in `plan`. */
  const chosenIn = (plan: ImportPlan.Type): readonly Option.Option<RecordChoice.Type>[] =>
    people.map((person) =>
      Option.flatMap(ImportPlan.get(plan, keyOf(person)), ({ chosen }) => chosen)
    )

  /** The id the clinic's Tyra is written under in `plan`. */
  const clinicIdIn = (plan: ImportPlan.Type): Option.Option<string> =>
    Option.flatMap(ImportPlan.get(plan, keyOf(clinicTyra)), (entry) =>
      ImportPlan.idIfAdded(plan, entry)
    )

  it('should take back every answer to the question, an earlier one too, when the records a first answer left asked were answered after it', () => {
    // Arrange — two answers to one question: a.har and b.har are one, then c.har and d.har are another
    const fourPeople = ['a.har', 'b.har', 'c.har', 'd.har'].map((fileName) =>
      personIn(fileName, { birthDate: BORN, healthCard: '1234' })
    )
    const [a, b, c, d] = fourPeople
    if (a === undefined || b === undefined || c === undefined || d === undefined) {
      throw new Error('Four people are asked about')
    }
    const answeredTwice = saidToBeOne(saidToBeOne(planOf(fourPeople), [a, b]), [c, d])
    const isChosenIn = (plan: ImportPlan.Type): readonly boolean[] =>
      fourPeople.map((person) =>
        Option.exists(ImportPlan.get(plan, keyOf(person)), ({ chosen }) => Option.isSome(chosen))
      )

    // Act
    const plan = takenBack(answeredTwice)

    // Assert
    expect({
      chosenWhenAnswered: isChosenIn(answeredTwice),
      chosenWhenTakenBack: isChosenIn(plan),
    }).toEqual({
      chosenWhenAnswered: [true, true, true, true],
      chosenWhenTakenBack: [false, false, false, false],
    })
  })

  it('should leave in the server record a record with a server match of its own that the answer sent there alone', () => {
    // Arrange
    const answered = Either.getOrThrow(
      applySamePersonAnswer(asked, {
        onePerson: Option.some(
          OnePerson.IntoExistingRecord({ records: [keyOf(clinicTyra)], existing: storedTyra })
        ),
        savedAsNew: [keyOf(labTyra), keyOf(imageTyra)],
      })
    )

    // Act
    const plan = takenBack(answered)

    // Assert
    expect({ clinicId: clinicIdIn(plan), othersChosen: chosenIn(plan).slice(1) }).toEqual({
      clinicId: Option.some('p-1'),
      othersChosen: [Option.none(), Option.none()],
    })
  })

  it('should take back a record sent to a server record on its own card when the answer sent another there too', () => {
    // Arrange — the clinic's Tyra sent to p-1 on its own card, then the lab's sent there by the answer
    const sentAlone = Option.getOrThrow(chooseExisting(asked, keyOf(clinicTyra), storedTyra))
    const answered = Either.getOrThrow(
      applySamePersonAnswer(sentAlone, {
        onePerson: Option.some(
          OnePerson.IntoExistingRecord({ records: [keyOf(labTyra)], existing: storedTyra })
        ),
        savedAsNew: [keyOf(imageTyra)],
      })
    )

    // Act
    const plan = takenBack(answered)

    // Assert
    expect({ clinicIdWhenAnswered: clinicIdIn(answered), chosen: chosenIn(plan) }).toEqual({
      clinicIdWhenAnswered: Option.some('p-1'),
      chosen: [Option.none(), Option.none(), Option.none()],
    })
  })

  it.each([
    {
      sent: 'the answer sent alone',
      plan: () => saidToBeIn(asked, [clinicTyra], storedTyra),
      takenBack: [false, true, true],
    },
    {
      sent: 'its own card sent where the answer sent another',
      plan: () =>
        saidToBeIn(
          Option.getOrThrow(chooseExisting(asked, keyOf(clinicTyra), storedTyra)),
          [labTyra],
          storedTyra
        ),
      takenBack: [true, true, true],
    },
  ])(
    'should say which records taking back takes back, as it takes them back, for a record with a server match that $sent to the server record',
    ({ plan, takenBack: expected }) => {
      // Arrange
      const answered = plan()
      const question = Option.getOrThrow(Arr.head(SamePersonQuestion.questionsOf(answered)))

      // Act
      const isTakenBack = isTakenBackWithAnswersTo(answered, question)

      // Assert
      expect({
        said: question.records.map(({ entry }) => isTakenBack(entry)),
        takenBack: chosenIn(takenBack(answered)).map((chosen) => Option.isNone(chosen)),
      }).toEqual({ said: expected, takenBack: expected })
    }
  )

  it('should take back a choice made by hand for a record the question decides, as an answer’s', () => {
    // Arrange — the lab's and the image's Tyra each saved as new on their own cards, no answer given
    const decidedByHand = ImportPlan.choose(
      asked,
      [keyOf(labTyra), keyOf(imageTyra)],
      RecordChoice.SaveAsNewRecord()
    )

    // Act
    const plan = takenBack(decidedByHand)

    // Assert
    expect({ chosenByHand: chosenIn(decidedByHand), chosen: chosenIn(plan) }).toEqual({
      chosenByHand: [
        Option.none(),
        Option.some(RecordChoice.SaveAsNewRecord()),
        Option.some(RecordChoice.SaveAsNewRecord()),
      ],
      chosen: [Option.none(), Option.none(), Option.none()],
    })
  })
})
