import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Effect, Either, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { type FileSetRecord, RecordKeyed } from '../domain/index.ts'
import { FindCandidates, FindExternalReferenceTargets } from '../planning/index.ts'
import {
  clinicTyra,
  labTyra,
  nadia,
  namesakeTyra,
  personIn,
  pharmacyTyra,
  resultOfPersonIn,
} from '../testing/same-person.test-helpers.ts'
import {
  type AnswerSamePersonQuestion,
  asTickedAtFirst,
  everyoneSeparate,
} from './answer-same-person-question.ts'
import { importFileSetRecordsWithSuggestions } from './import-with-suggestions.ts'

/**
 * Covers an import with no reviewer that holds records that may be one
 * person: what it writes by its caller's answer, and that it writes nothing
 * without one.
 */

/** What importing `fileSetRecords` onto a server that holds nothing writes, or the files of the records nobody decided. */
const importedAnswering = (
  fileSetRecords: readonly FileSetRecord.Type[],
  answerSamePersonQuestion?: AnswerSamePersonQuestion
): Promise<Either.Either<readonly FhirResourceWithId[], readonly string[]>> =>
  Effect.runPromise(
    importFileSetRecordsWithSuggestions(
      fileSetRecords,
      FindCandidates.nothingFound,
      FindExternalReferenceTargets.nothingFound,
      answerSamePersonQuestion
    ).pipe(
      Effect.map(({ resources }) => resources),
      Effect.mapError(({ records }) => records.map(({ designation }) => designation)),
      Effect.either
    )
  )

/** What tells the people among `resources` apart. */
const peopleIn = (resources: readonly FhirResourceWithId[]): readonly object[] =>
  resources.flatMap((resource) =>
    resource.resourceType === 'Patient'
      ? [
          {
            id: resource.id,
            names: resource.name.map(({ given, family }) => [...given, family].join(' ')),
            birthDate: resource.birthDate,
            gender: resource.gender,
            phones: resource.telecom.map(({ value }) => value),
            identifiers: resource.identifier.map(({ value }) => value),
          },
        ]
      : []
  )

/** Says that the records of `files` are one person, of every question. */
const combining =
  (...onePerson: readonly FileSetRecord.Type[]): AnswerSamePersonQuestion =>
  () =>
    Option.some(onePerson.map(RecordKeyed.keyOf))

describe('importFileSetRecordsWithSuggestions, records that may be one person', () => {
  it('should write nothing and name them when no answer is given, and nobody else', async () => {
    // Act
    const imported = await importedAnswering([labTyra, nadia, clinicTyra])

    // Assert
    expect(imported).toEqual(Either.left(['lab.pdf', 'clinic.har']))
  })

  it('should write one Patient of those the caller says are one, with what each of them states, every reference on it, and the others beside it', async () => {
    // Act
    const imported = await importedAnswering(
      [
        pharmacyTyra,
        labTyra,
        clinicTyra,
        namesakeTyra,
        resultOfPersonIn('lab.pdf'),
        resultOfPersonIn('pharmacy.har'),
      ],
      combining(pharmacyTyra, labTyra, clinicTyra)
    )

    // Assert
    const resources = Either.getOrThrow(imported)
    expect({
      people: peopleIn(resources),
      subjects: resources.flatMap((resource) =>
        resource.resourceType === 'Observation' ? [resource.subject?.reference] : []
      ),
    }).toEqual({
      people: [
        {
          id: pharmacyTyra.provisionalId.id,
          names: ['Tyra Banks'],
          birthDate: '1990-04-02',
          gender: 'female',
          phones: ['555-0100'],
          identifiers: [
            'account-in-pharmacy.har',
            'account-in-lab.pdf',
            '1234',
            'account-in-clinic.har',
          ],
        },
        {
          id: namesakeTyra.provisionalId.id,
          names: ['Tyra Banks'],
          birthDate: '1962-11-30',
          gender: null,
          phones: [],
          identifiers: ['account-in-other-lab.pdf', '8870'],
        },
      ],
      subjects: Arr.replicate(`Patient/${pharmacyTyra.provisionalId.id}`, 2),
    })
  })

  it('should write each separately when the caller says none are one', async () => {
    // Act
    const imported = await importedAnswering([pharmacyTyra, labTyra, clinicTyra], everyoneSeparate)

    // Assert
    expect(Either.map(imported, (resources) => resources.map(literalReferenceOf))).toEqual(
      Either.right(
        [pharmacyTyra, labTyra, clinicTyra].map(
          ({ provisionalId }) => `Patient/${provisionalId.id}`
        )
      )
    )
  })

  it.each([
    {
      saying: 'two left out that may be one another',
      answer: combining(labTyra, clinicTyra),
      undecided: ['pharmacy.har', 'other-lab.pdf'],
    },
    {
      saying: 'all, when it names one record alone',
      answer: combining(labTyra),
      undecided: ['pharmacy.har', 'lab.pdf', 'clinic.har', 'other-lab.pdf'],
    },
  ])('should write nothing and name $saying', async ({ answer, undecided }) => {
    // Act
    const imported = await importedAnswering(
      [pharmacyTyra, labTyra, clinicTyra, namesakeTyra],
      answer
    )

    // Assert
    expect(imported).toEqual(Either.left(undecided))
  })
})

describe('asTickedAtFirst', () => {
  it('should combine those presumed to be one person, and leave a question with none ticked undecided', async () => {
    // Arrange
    const nadiaUndated = personIn('nadia-clinic.har', { family: 'Okafor', given: ['Nadia'] })

    // Act
    const [presumed, onlyPossible] = await Promise.all([
      importedAnswering([labTyra, clinicTyra, nadia], asTickedAtFirst),
      importedAnswering([labTyra, clinicTyra, nadia, nadiaUndated], asTickedAtFirst),
    ])

    // Assert
    expect({
      presumed: Either.map(presumed, (resources) => resources.map(literalReferenceOf)),
      onlyPossible,
    }).toEqual({
      presumed: Either.right(
        [labTyra, nadia].map(({ provisionalId }) => `Patient/${provisionalId.id}`)
      ),
      onlyPossible: Either.left(['nadia.har', 'nadia-clinic.har']),
    })
  })
})
