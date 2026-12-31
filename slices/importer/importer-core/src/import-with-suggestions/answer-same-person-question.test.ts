import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  DecodeFunction,
  Section,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Effect, Either, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { type FileSetRecord, ImportPlan, RecordKeyed, SamePersonQuestion } from '../domain/index.ts'
import { FindCandidates, FindExternalReferenceTargets } from '../planning/index.ts'
import { fuzzyMatches, serverHolding, stored } from '../testing/import-plan.test-helpers.ts'
import { fakeRegistryOf } from '../testing/read-picked-files.test-helpers.ts'
import { planOf } from '../testing/resolve-plan.test-helpers.ts'
import {
  clinicTyra,
  labTyra,
  nadia,
  namesakeTyra,
  personIn,
  pharmacyTyra,
  resultByHealthCard,
  resultOfPersonIn,
} from '../testing/same-person.test-helpers.ts'
import {
  type AnswerSamePersonQuestion,
  asTickedAtFirst,
  everyoneSeparate,
  withQuestionsAnswered,
} from './answer-same-person-question.ts'
import {
  importFileSetRecordsWithSuggestions,
  importWithSuggestions,
} from './import-with-suggestions.ts'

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

/** What each of four files holds: its Patient, and results naming them by the pharmacy's account number, or by a health card number, in the pharmacy's file one only the lab's and the clinic's Patients carry. */
const RECORDS_BY_FILE: Readonly<Record<string, readonly FileSetRecord.Type[]>> = {
  'pharmacy.har': [
    pharmacyTyra,
    resultOfPersonIn('pharmacy.har'),
    resultByHealthCard('sent-to-pharmacy', 'pharmacy.har'),
  ],
  'lab.pdf': [labTyra, resultByHealthCard('lab-a1c', 'lab.pdf')],
  'clinic.har': [clinicTyra, resultByHealthCard('clinic-a1c', 'clinic.har')],
  'other-lab.pdf': [namesakeTyra, resultByHealthCard('namesake-a1c', 'other-lab.pdf', '8870')],
}

/** A registry whose HAR format claims every file and reads {@link RECORDS_BY_FILE} off its name. */
const registryOfFourFiles = fakeRegistryOf({
  har: {
    detect: () => true,
    decode: DecodeFunction.make({
      format: 'har',
      decodeFileSet: ([file]) =>
        Effect.succeed({
          pickedFiles: [DecodedFileSet.unidentified(file)],
          sectionedList: SectionedList.make([
            Section.make(
              'records',
              (RECORDS_BY_FILE[file.fileName] ?? []).map(({ designation, resource }) => ({
                fileSetScopedKey: designation,
                resource,
                sourceUrl: Option.none(),
              }))
            ),
          ]),
          notes: [],
          asOfTimes: [],
          answeredDecodeDiagnosticQuestions: [],
        }),
    }),
  },
})

describe('importWithSuggestions, four files of which three are one person’s', () => {
  it('should write one Patient with every reference to any of the three on it, and the namesake with their own', async () => {
    // Act
    const { resources } = await Effect.runPromise(
      importWithSuggestions(
        registryOfFourFiles,
        Object.keys(RECORDS_BY_FILE).map((fileName) => ({
          fileName,
          bytes: new TextEncoder().encode(fileName),
          lastModified: Option.none(),
        })),
        FindCandidates.nothingFound,
        FindExternalReferenceTargets.nothingFound,
        combining(pharmacyTyra, labTyra, clinicTyra)
      )
    )

    // Assert
    const tyra = `Patient/${pharmacyTyra.provisionalId.id}`
    const namesake = `Patient/${namesakeTyra.provisionalId.id}`
    expect({
      people: resources
        .filter(({ resourceType }) => resourceType === 'Patient')
        .map(literalReferenceOf),
      subjects: resources.flatMap((resource) =>
        resource.resourceType === 'Observation'
          ? [[resource.identifier[0]?.value, resource.subject?.reference]]
          : []
      ),
    }).toEqual({
      people: [tyra, namesake],
      subjects: [
        ['result-in-pharmacy.har', tyra],
        ['sent-to-pharmacy', tyra],
        ['lab-a1c', tyra],
        ['clinic-a1c', tyra],
        ['namesake-a1c', namesake],
      ],
    })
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

describe('withQuestionsAnswered', () => {
  it('should leave a question unanswered when the server may hold one of those it would combine', () => {
    // Arrange — the server may hold the clinic's Tyra, by name
    const plan = planOf(
      [labTyra, clinicTyra],
      serverHolding([
        [
          RecordKeyed.keyOf(clinicTyra),
          fuzzyMatches([stored({ resourceType: 'Patient', id: 'p-1' }), 'probable']),
        ],
      ])
    )
    const [question] = SamePersonQuestion.questionsOf(plan)

    // Act
    const answered = withQuestionsAnswered(plan, asTickedAtFirst)

    // Assert
    expect({
      tickedAtFirst: question?.tickedAtFirst,
      keysToDecide: ImportPlan.keysToDecide(answered),
    }).toEqual({
      tickedAtFirst: [labTyra, clinicTyra].map(RecordKeyed.keyOf),
      keysToDecide: ImportPlan.keysToDecide(plan),
    })
  })
})
