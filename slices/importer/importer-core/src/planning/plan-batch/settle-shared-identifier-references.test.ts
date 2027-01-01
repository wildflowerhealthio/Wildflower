import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  type FileSetRecord,
  ImportPlan,
  IncomingResource,
  RecordKeyed,
  RecordReferences,
} from '../../domain/index.ts'
import { answerSamePersonQuestion } from '../../review/answer-same-person-question.ts'
import { patientsWrittenBy, writtenBy } from '../../testing/combined-records.test-helpers.ts'
import {
  detached,
  fileSetRecordOf,
  observationWire,
  OTHER_SOURCE,
  SOURCE,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { planAsSuggestedOf } from '../../testing/resolve-plan.test-helpers.ts'
import { groupFileSetRecords } from './group-file-set-records.ts'

/**
 * Covers a reference by an identifier several records of an import share:
 * which record it names, by the file set that states it, and whose record
 * a result so named is written on, however the reviewer answers who is one
 * person.
 */

/** A health card number: on every record of a person, so no record's key. */
const HEALTH_CARD = { system: 'https://health-card.example/hcn', value: '3648223849' }

const LAB = 'lifelabs.pdf'
const CLINIC = 'clinic.har'

/** Tyra as the lab holds her: keyed by `lab-tyra`, carrying her health card number. */
const labTyra = fileSetRecordOf(
  detached(
    tyraWire('lab-tyra', { identifier: [{ system: SOURCE, value: 'lab-tyra' }, HEALTH_CARD] })
  ),
  'tyra',
  LAB
)

/** Tyra as the clinic holds her: keyed by `clinic-tyra` in another system, carrying the same health card number. */
const clinicTyra = fileSetRecordOf(
  detached(
    tyraWire('clinic-tyra', {
      identifier: [{ system: OTHER_SOURCE, value: 'clinic-tyra' }, HEALTH_CARD],
    })
  ),
  'tyra',
  CLINIC
)

/** Nadia as the clinic holds her: another name and birth date, under the health card number the lab gives for Tyra. */
const clinicNadia = fileSetRecordOf(
  detached({
    resourceType: 'Patient',
    identifier: [{ system: OTHER_SOURCE, value: 'clinic-nadia' }, HEALTH_CARD],
    name: [{ family: 'Okafor', given: ['Nadia'] }],
    birthDate: '1961-02-03',
  }),
  'nadia',
  CLINIC
)

/** The Patient a file that only names Tyra by her health card number implies. */
const impliedTyra = fileSetRecordOf(
  detached({
    resourceType: 'Patient',
    identifier: [HEALTH_CARD],
    name: [{ text: 'Tyra Ashford' }],
  }),
  'a1c#placeholder',
  LAB,
  { isImplied: true }
)

/** A result keyed by `name` that `fileName` brings, its `subject` named by health card number alone, with `display` when given. */
const resultByHealthCard = (
  name: string,
  fileName: string,
  display: string | null = 'Tyra Ashford'
): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({
      ...observationWire,
      identifier: [{ system: SOURCE, value: name }],
      subject: { type: 'Patient', identifier: HEALTH_CARD, display },
    }),
    name,
    fileName
  )

const labResult = resultByHealthCard('a1c', LAB)
const clinicResult = resultByHealthCard('ferritin', CLINIC)

/** The batch-scoped key of the record each of `holders`' `subject` names among `fileSetRecords`; `null` for one that names none. */
const subjectsNamedAmong = (
  fileSetRecords: readonly FileSetRecord.Type[],
  holders: readonly FileSetRecord.Type[]
): readonly (string | null)[] => {
  const { records, recordReferences } = groupFileSetRecords(fileSetRecords)
  return holders.map((holder) => {
    const named = records.find(({ key }) =>
      RecordReferences.referrersOf(recordReferences, key).some((referrer) =>
        RecordKeyed.sameKey(holder, referrer)
      )
    )
    return named?.batchScopedKeys[0] ?? null
  })
}

/** Whose record each Observation `plan` writes is on, by the result's own identifier: the identifiers that Patient is written with. */
const patientOfEachResultWrittenBy = (plan: ImportPlan.Type): Record<string, readonly string[]> => {
  const written = writtenBy(plan)
  const identifiersOfPatientAt = (literal: string | null | undefined): readonly string[] =>
    patientsWrittenBy(plan)
      .filter(({ id }) => `Patient/${id}` === literal)
      .flatMap(({ identifier }) => identifier.map(({ value }) => value ?? ''))
  return Object.fromEntries(
    written.flatMap((resource: FhirResourceWithId) =>
      resource.resourceType === 'Observation'
        ? [
            [
              resource.identifier[0]?.value ?? '',
              identifiersOfPatientAt(resource.subject?.reference),
            ] as const,
          ]
        : []
    )
  )
}

/** `plan` with the question about `asked` answered: the records of `onePerson` are one person, every other apart. */
const answered = (
  plan: ImportPlan.Type,
  asked: FileSetRecord.Type,
  onePerson: readonly FileSetRecord.Type[]
): ImportPlan.Type =>
  Option.getOrThrow(
    answerSamePersonQuestion(plan, RecordKeyed.keyOf(asked), {
      onePerson: onePerson.map(RecordKeyed.keyOf),
      editOfCombined: Option.none(),
    })
  )

describe('groupFileSetRecords, a reference by an identifier several records share', () => {
  it('should name the record each reference’s own file set holds', () => {
    // Arrange
    const fileSetRecords = [labTyra, clinicTyra, labResult, clinicResult]

    // Act
    const named = subjectsNamedAmong(fileSetRecords, [labResult, clinicResult])

    // Assert
    expect(named).toEqual([`${LAB}/tyra`, `${CLINIC}/tyra`])
  })

  it('should name the person a file set only names, whoever another file set holds under that identifier', () => {
    // Arrange
    const fileSetRecords = [impliedTyra, clinicNadia, labResult]

    // Act
    const named = subjectsNamedAmong(fileSetRecords, [labResult])

    // Assert
    expect(named).toEqual([`${LAB}/a1c#placeholder`])
  })

  it('should name the one person any file set holds, from a file set that neither holds nor names anyone, whoever another file set only names', () => {
    // Arrange — the lab only names Tyra; other.har states the number with no name, so implies no one
    const elsewhere = resultByHealthCard('b12', 'other.har', null)
    const fileSetRecords = [clinicTyra, impliedTyra, labResult, elsewhere]

    // Act
    const named = subjectsNamedAmong(fileSetRecords, [labResult, elsewhere])

    // Assert
    expect(named).toEqual([`${LAB}/a1c#placeholder`, `${CLINIC}/tyra`])
  })

  it('should name none from a file set that only names the number, though the person it implies is one another file set holds under that key', () => {
    // Arrange — the lab's Tyra is keyed by the health card number itself
    const labTyraKeyedByHealthCard = fileSetRecordOf(
      detached(tyraWire('x', { identifier: [HEALTH_CARD, { system: SOURCE, value: 'lab-tyra' }] })),
      'tyra',
      LAB
    )
    const impliedElsewhere = fileSetRecordOf(
      detached({
        resourceType: 'Patient',
        identifier: [HEALTH_CARD],
        name: [{ text: 'Tyra Ashford' }],
      }),
      'b12#placeholder',
      'other.har',
      { isImplied: true }
    )
    const elsewhere = resultByHealthCard('b12', 'other.har')
    const fileSetRecords = [labTyraKeyedByHealthCard, clinicNadia, impliedElsewhere, elsewhere]

    // Act
    const named = subjectsNamedAmong(fileSetRecords, [elsewhere])

    // Assert
    expect(named).toEqual([null])
  })

  it('should keep a record on the person its own file set holds when another file set that holds no one brings it too', () => {
    // Arrange
    const inLab = resultByHealthCard('a1c', LAB, null)
    const inOther = resultByHealthCard('a1c', 'other.har', null)

    // Act
    const named = [
      subjectsNamedAmong([labTyra, clinicNadia, inLab, inOther], [inLab]),
      subjectsNamedAmong([inOther, clinicNadia, labTyra, inLab], [inLab]),
    ]

    // Assert
    expect(named).toEqual([[`${LAB}/tyra`], [`${LAB}/tyra`]])
  })

  it('should name none for a record two file sets bring, each holding another person under the identifier, in either order', () => {
    // Arrange
    const inLab = resultByHealthCard('a1c', LAB)
    const inClinic = resultByHealthCard('a1c', CLINIC)

    // Act
    const named = [
      subjectsNamedAmong([labTyra, clinicNadia, inLab, inClinic], [inLab]),
      subjectsNamedAmong([clinicNadia, labTyra, inClinic, inLab], [inLab]),
    ]

    // Assert
    expect(named).toEqual([[null], [null]])
  })

  it('should name none when the reference’s file set holds none of several held, or two', () => {
    // Arrange
    const elsewhere = resultByHealthCard('b12', 'other.har')
    const secondInClinic = resultByHealthCard('tsh', CLINIC)
    const fileSetRecords = [labTyra, clinicTyra, clinicNadia, elsewhere, secondInClinic]

    // Act
    const named = subjectsNamedAmong(fileSetRecords, [elsewhere, secondInClinic])

    // Assert
    expect(named).toEqual([null, null])
  })

  it('should put a fill that names no one on the person its prescription’s file set holds, though the fill is in another', () => {
    // Arrange
    const prescription = fileSetRecordOf(
      detached({
        resourceType: 'MedicationRequest',
        identifier: [{ system: SOURCE, value: 'rx-1' }],
        status: 'active',
        intent: 'order',
        medicationCodeableConcept: { text: 'Amoxicillin' },
        subject: { type: 'Patient', identifier: HEALTH_CARD },
      }),
      'rx-1',
      CLINIC
    )
    const fill = fileSetRecordOf(
      detached({
        resourceType: 'MedicationDispense',
        identifier: [{ system: SOURCE, value: 'fill-1' }],
        status: 'completed',
        medicationCodeableConcept: { text: 'Amoxicillin' },
        authorizingPrescription: [
          { type: 'MedicationRequest', identifier: { system: SOURCE, value: 'rx-1' } },
        ],
      }),
      'fill-1',
      LAB
    )
    const fileSetRecords = [labTyra, clinicTyra, prescription, fill]

    // Act
    const named = subjectsNamedAmong(fileSetRecords, [prescription, fill])

    // Assert
    expect(named).toEqual([`${CLINIC}/tyra`, `${CLINIC}/tyra`])
  })

  it('should keep the reference’s identifier and display beside the literal it gains', () => {
    // Arrange
    const fileSetRecords = [labTyra, clinicTyra, labResult]

    // Act
    const { records } = groupFileSetRecords(fileSetRecords)

    // Assert
    const result = records.find((record) => RecordKeyed.sameKey(record, labResult))
    const tyra = records.find((record) => RecordKeyed.sameKey(record, labTyra))
    expect(result === undefined ? null : IncomingResource.resourceOf(result)).toMatchObject({
      subject: {
        reference: tyra?.provisionalLiterals[0],
        identifier: { value: HEALTH_CARD.value },
        display: 'Tyra Ashford',
      },
    })
  })

  it('should leave every record as it came when no identifier is shared', () => {
    // Arrange
    const fileSetRecords = [labTyra, labResult]

    // Act
    const { records } = groupFileSetRecords(fileSetRecords)

    // Assert
    expect(records.map(IncomingResource.resourceOf)).toEqual(
      fileSetRecords.map(IncomingResource.resourceOf)
    )
  })
})

describe('an import whose files name people by a number several of them share', () => {
  it('should write each file’s results on that file’s person when they are kept apart', () => {
    // Arrange
    const asked = planAsSuggestedOf([labTyra, clinicTyra, labResult, clinicResult])

    // Act
    const plan = answered(asked, labTyra, [])

    // Assert
    expect(patientOfEachResultWrittenBy(plan)).toEqual({
      a1c: ['lab-tyra', HEALTH_CARD.value],
      ferritin: ['clinic-tyra', HEALTH_CARD.value],
    })
  })

  it('should write every file’s results on the one person they are said to be', () => {
    // Arrange
    const asked = planAsSuggestedOf([labTyra, clinicTyra, labResult, clinicResult])

    // Act
    const plan = answered(asked, labTyra, [labTyra, clinicTyra])

    // Assert
    expect(patientsWrittenBy(plan)).toHaveLength(1)
    expect(patientOfEachResultWrittenBy(plan)).toEqual({
      a1c: ['lab-tyra', HEALTH_CARD.value, 'clinic-tyra'],
      ferritin: ['lab-tyra', HEALTH_CARD.value, 'clinic-tyra'],
    })
  })

  it('should write on the one person every result that names them, also from a file that neither holds nor names anyone, when the one a file only names is said to be the one another holds', () => {
    // Arrange
    const elsewhere = resultByHealthCard('b12', 'other.har', null)
    const asked = planAsSuggestedOf([clinicTyra, impliedTyra, labResult, elsewhere])

    // Act
    const plan = answered(asked, clinicTyra, [clinicTyra, impliedTyra])

    // Assert
    expect(patientsWrittenBy(plan)).toHaveLength(1)
    expect(patientOfEachResultWrittenBy(plan)).toEqual({
      a1c: ['clinic-tyra', HEALTH_CARD.value],
      b12: ['clinic-tyra', HEALTH_CARD.value],
    })
  })

  it('should ask whether the person one file only names is the one another holds, and write its results on nobody else when they are not', () => {
    // Arrange
    const asked = planAsSuggestedOf([impliedTyra, clinicNadia, labResult])

    // Act
    const plan = answered(asked, clinicNadia, [])

    // Assert
    expect(
      ImportPlan.samePersonQuestionAbout(asked, RecordKeyed.keyOf(impliedTyra)).pipe(
        Option.map(({ question }) => question.recordKeys.length)
      )
    ).toEqual(Option.some(2))
    expect(patientsWrittenBy(plan).map(({ name }) => name[0]?.family ?? name[0]?.text)).toEqual([
      'Tyra Ashford',
      'Okafor',
    ])
    expect(patientOfEachResultWrittenBy(plan)).toEqual({ a1c: [HEALTH_CARD.value] })
  })
})
