import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, Either, FastCheck as fc, Option, Order, pipe } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  type FileSetRecord,
  ImportPlan,
  RecordChoice,
  RecordDesignation,
  type RecordKey,
  RecordKeyed,
  SamePersonQuestion,
} from '../domain/index.ts'
import { fuzzyMatches, serverHolding, stored } from '../testing/import-plan.test-helpers.ts'
import { planOf, resolutionOf, resolvedOf } from '../testing/resolve-plan.test-helpers.ts'
import {
  personIn,
  resultByHealthCard,
  resultOfPersonIn,
  type WrittenPerson,
} from '../testing/same-person.test-helpers.ts'
import { applySamePersonAnswer, planToAnswerOn } from './apply-same-person-answer.ts'
import { chooseExisting } from './choose-existing.ts'
import {
  combineCandidatesOfType,
  combineIncomingRecords,
  recordsToCombineOf,
} from './combine-incoming-records.ts'
import { editOfTerminalFrom, synthesizedCombinationOf } from './synthesize-combined-resource.ts'

/**
 * Covers same-person questions whatever the files, their order and the
 * reviewer's steps: what an answer writes, and that what a question offers
 * is what it accepts.
 */

const keyOf = RecordKeyed.keyOf

/** An import: its file-set records, and which of its people the server may hold by name. */
interface GeneratedPeople {
  readonly people: readonly FileSetRecord.Type[]
  readonly results: readonly FileSetRecord.Type[]
  readonly heldByName: readonly FileSetRecord.Type[]
}

const writtenPersonArbitrary: fc.Arbitrary<WrittenPerson> = fc.record(
  {
    resourceType: fc.constantFrom<'Patient' | 'Practitioner'>(
      'Patient',
      'Patient',
      'Patient',
      'Practitioner'
    ),
    family: fc.constantFrom('Banks', 'Okafor'),
    given: fc.constantFrom(['Tyra'], ['T.'], ['Tyra', 'Belle'], ['Nadia']),
    birthDate: fc.constantFrom('1990-04-02', '1962-11-30'),
    healthCard: fc.constantFrom('1234', '8870'),
  },
  { requiredKeys: ['resourceType', 'family', 'given'] }
)

/** A few people, each in a file of their own that may only name them, a result in each naming them there, some by card, and some results in files that hold nobody. */
const generatedPeopleArbitrary: fc.Arbitrary<GeneratedPeople> = fc
  .record({
    written: fc.array(fc.tuple(writtenPersonArbitrary, fc.boolean(), fc.boolean()), {
      minLength: 2,
      maxLength: 5,
    }),
    cardsNamedElsewhere: fc.subarray(['1234', '8870']),
  })
  .map(({ written, cardsNamedElsewhere }) => {
    const people = written.map(([person, isImplied], index) =>
      personIn(`file-${index}.har`, person, { isImplied })
    )
    const results = written.flatMap(([{ resourceType, healthCard }, , isByCard], index) =>
      resourceType === 'Practitioner'
        ? []
        : [
            isByCard && healthCard !== undefined
              ? resultByHealthCard(`by-card-${index}`, `file-${index}.har`, healthCard)
              : resultOfPersonIn(`file-${index}.har`),
          ]
    )
    return {
      people,
      results: [
        ...results,
        ...cardsNamedElsewhere.map((card) =>
          resultByHealthCard(`about-${card}`, `${card}.har`, card)
        ),
      ],
    }
  })
  .chain(({ people, results }) =>
    fc.record({
      people: fc.constant(people),
      results: fc.constant(results),
      heldByName: fc.subarray([...people], { maxLength: people.length }),
    })
  )

/** The plan of `fileSetRecords`, on a server that may hold each of `heldByName`. */
const planOnServer = (
  fileSetRecords: readonly FileSetRecord.Type[],
  heldByName: readonly FileSetRecord.Type[]
): ImportPlan.Type =>
  planOf(
    fileSetRecords,
    serverHolding(
      heldByName.map((person) => [
        keyOf(person),
        fuzzyMatches([
          stored({
            resourceType: person.resource.resourceType,
            id: `s-${person.designation.replaceAll('.', '-')}`,
          }),
          'possible',
        ]),
      ])
    )
  )

/** `plan` with the records of `question` under `onePerson` said to be one, as the page answers it; all kept separate when there are none. */
const answered = (
  plan: ImportPlan.Type,
  question: SamePersonQuestion.Type,
  onePerson: readonly RecordKey.Type[]
): Either.Either<ImportPlan.Type, unknown> => {
  if (onePerson.length < 2) {
    return applySamePersonAnswer(plan, {
      combination: Option.none(),
      savedAsNew: SamePersonQuestion.stillUndecidedOf(plan, question).map(keyOf),
    })
  }
  const answeredOn = planToAnswerOn(plan, question, onePerson)
  const recordsToCombine = Option.getOrThrow(recordsToCombineOf(answeredOn, onePerson))
  return Either.flatMap(synthesizedCombinationOf(answeredOn, recordsToCombine), (combination) =>
    applySamePersonAnswer(plan, {
      combination: Option.some({
        ...recordsToCombine,
        editOfTerminal: editOfTerminalFrom(combination, combination.synthesized),
      }),
      savedAsNew: SamePersonQuestion.savedAsNewBesideTicked(plan, question, onePerson),
    })
  )
}

/** What tells one person's records from another's in `plan`: the files of each person written, and whose each result is, by those files. */
const whoIsWhoIn = (
  plan: ImportPlan.Type,
  { people, results }: GeneratedPeople
): { readonly people: readonly string[]; readonly results: readonly (readonly string[])[] } => {
  const literalWhereAdded = (person: FileSetRecord.Type): Option.Option<string> =>
    pipe(
      ImportPlan.get(plan, keyOf(person)),
      Option.flatMap((entry) => ImportPlan.idIfAdded(plan, entry)),
      Option.map((id) => `${person.resource.resourceType}/${id}`)
    )
  const filesByLiteral = Arr.groupBy(people, (person) =>
    Option.getOrElse(literalWhereAdded(person), () => 'undecided')
  )
  const filesUnder = (literal: string): string =>
    Arr.sort(
      (filesByLiteral[literal] ?? []).map(({ designation }) => designation),
      Order.string
    ).join('+')
  const resolution = resolutionOf(plan)
  return {
    people: Arr.sort(
      Object.keys(filesByLiteral).map(
        (literal) => `${literal === 'undecided' ? 'undecided ' : ''}${filesUnder(literal)}`
      ),
      Order.string
    ),
    results: results.map((result) => [
      result.designation,
      ...resolvedOf(resolution, result).resolvedReferences.map(({ reference }) =>
        reference.reference === null ? 'nobody' : filesUnder(reference.reference)
      ),
    ]),
  }
}

/** The keys of the records of `question` whose file `isPicked`. */
const pickedBy = (
  question: SamePersonQuestion.Type,
  isPicked: (file: string) => boolean
): readonly RecordKey.Type[] =>
  question.records
    .filter(({ entry }) => isPicked(RecordDesignation.designationOf(entry)))
    .map(({ entry }) => keyOf(entry))

describe('Same-person answers, whatever the order of the files', () => {
  it('should write the same people with the same results on each', () => {
    fc.assert(
      fc.property(
        generatedPeopleArbitrary.chain((generated) => {
          const fileSetRecords = [...generated.people, ...generated.results]
          return fc.record({
            generated: fc.constant(generated),
            fileSetRecords: fc.constant(fileSetRecords),
            reordered: fc.shuffledSubarray(fileSetRecords, { minLength: fileSetRecords.length }),
            saidToBeOne: fc.subarray(generated.people.map(({ designation }) => designation)),
          })
        }),
        ({ generated, fileSetRecords, reordered, saidToBeOne }) => {
          // Act
          const [asPicked, asReordered] = [fileSetRecords, reordered].map((inOrder) => {
            const asked = planOnServer(inOrder, generated.heldByName)
            const plan = Arr.reduce(
              SamePersonQuestion.questionsOf(asked),
              asked,
              (soFar, question) =>
                Either.getOrThrow(
                  answered(
                    soFar,
                    question,
                    pickedBy(question, (file) => saidToBeOne.includes(file))
                  )
                )
            )
            return whoIsWhoIn(plan, generated)
          })

          // Assert
          expect(asReordered).toEqual(asPicked)
        }
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

/** A reviewer's step: what they do, to the record at `index`, and which way. */
interface Step {
  readonly act: 'saveAsNew' | 'dontAdd' | 'reset' | 'pickExisting' | 'combine' | 'answer'
  readonly index: number
  readonly option: number
}

const stepArbitrary: fc.Arbitrary<Step> = fc.record({
  act: fc.constantFrom<Step['act']>(
    'saveAsNew',
    'dontAdd',
    'reset',
    'reset',
    'pickExisting',
    'combine',
    'answer',
    'answer'
  ),
  index: fc.nat({ max: 20 }),
  option: fc.nat({ max: 31 }),
})

/** `plan` after `step`; `plan` itself when the machine would refuse it. */
const afterStep = (plan: ImportPlan.Type, { act, index, option }: Step): ImportPlan.Type => {
  const entry = plan.entries[index % plan.entries.length]
  if (entry === undefined) return plan
  const key = keyOf(entry)
  const isPickedByOption = (position: number): boolean =>
    Math.floor(option / 2 ** position) % 2 === 1
  if (act === 'saveAsNew') return ImportPlan.choose(plan, [key], RecordChoice.SaveAsNewRecord())
  if (act === 'dontAdd') return ImportPlan.choose(plan, [key], RecordChoice.DontAdd())
  if (act === 'reset') return ImportPlan.reset(plan, [key])
  if (act === 'pickExisting') {
    const { resourceType } = entry.record.resource
    if (resourceType !== 'Patient' && resourceType !== 'Practitioner') return plan
    const existing = stored({
      resourceType,
      id: `picked-${option % 2}`,
    })
    return Option.getOrElse(chooseExisting(plan, key, existing), () => plan)
  }
  if (act === 'combine') {
    const candidates = combineCandidatesOfType(plan, 'Patient')
      .filter((_, position) => isPickedByOption(position))
      .map(({ entry: candidate }) => keyOf(candidate))
    return pipe(
      recordsToCombineOf(plan, candidates),
      Option.flatMap((recordsToCombine) =>
        Either.getRight(
          combineIncomingRecords(plan, { ...recordsToCombine, editOfTerminal: Option.none() })
        )
      ),
      Option.getOrElse(() => plan)
    )
  }
  const questions = SamePersonQuestion.questionsOf(plan)
  const question = questions[index % Math.max(questions.length, 1)]
  if (question === undefined) return plan
  const onePerson = question.records
    .filter((_, position) => isPickedByOption(position))
    .map(({ entry: asked }) => keyOf(asked))
  return Either.getOrElse(answered(plan, question, onePerson), () => plan)
}

describe('Same-person questions, whatever the reviewer did before', () => {
  it('should accept what each open question ticks, and each answer should leave fewer records asked about and no more decisions', () => {
    fc.assert(
      fc.property(
        generatedPeopleArbitrary,
        fc.array(stepArbitrary, { maxLength: 8 }),
        ({ people, results, heldByName }, steps) => {
          // Arrange
          const plan = Arr.reduce(
            steps,
            planOnServer([...people, ...results], heldByName),
            afterStep
          )
          const stillAsked = (inPlan: ImportPlan.Type): number =>
            SamePersonQuestion.questionsOf(inPlan).flatMap((question) =>
              SamePersonQuestion.stillUndecidedOf(inPlan, question)
            ).length

          // Act
          const outcomes = SamePersonQuestion.questionsOf(plan)
            .filter((question) => SamePersonQuestion.stillUndecidedOf(plan, question).length > 0)
            .flatMap((question) => {
              const ticked = SamePersonQuestion.tickedAtFirstOf(
                SamePersonQuestion.stillAskedAboutOf(plan, question)
              )
              return [[], ...(ticked.length > 0 ? [ticked] : [])].map((onePerson) =>
                Either.match(answered(plan, question, onePerson), {
                  onLeft: (refusal) => ({ refusal }),
                  onRight: (after) => ({
                    asksOfFewer: stillAsked(after) < stillAsked(plan),
                    isAnotherDecision:
                      ImportPlan.keysToDecide(after).length > ImportPlan.keysToDecide(plan).length,
                    isOpenWhenKeptSeparate:
                      onePerson.length === 0 &&
                      SamePersonQuestion.stillUndecidedOf(after, question).length > 0,
                  }),
                })
              )
            })

          // Assert
          expect(outcomes).toEqual(
            outcomes.map(() => ({
              asksOfFewer: true,
              isAnotherDecision: false,
              isOpenWhenKeptSeparate: false,
            }))
          )
        }
      ),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })
})
