import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  Array as Arr,
  Either,
  Equal,
  Equivalence,
  FastCheck as fc,
  Option,
  Order,
  pipe,
} from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  FileSetMember,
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
import {
  answerRefusalOf,
  applySamePersonAnswer,
  OnePerson,
  planToAnswerOn,
  type SamePersonAnswer,
} from './apply-same-person-answer.ts'
import { chooseExisting } from './choose-existing.ts'
import {
  combineCandidatesOfType,
  combineIncomingRecords,
  recordsToCombineOf,
} from './combine-incoming-records.ts'
import { editOfTerminalFrom, synthesizedCombinationOf } from './synthesize-combined-resource.ts'
import { takeBackSamePersonAnswer } from './take-back-same-person-answer.ts'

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

/**
 * The answer the page gives to `question` when its records under
 * `onePerson` are said to be one person, who goes into the server record
 * `into` holds, or is combined as new when it holds none; all kept separate
 * when no record is said to be one, or one alone is combined as new.
 */
const answerOf = (
  plan: ImportPlan.Type,
  question: SamePersonQuestion.Type,
  onePerson: readonly RecordKey.Type[],
  into: Option.Option<FhirResourceWithId>
): Either.Either<SamePersonAnswer, unknown> => {
  const savedAsNew = SamePersonQuestion.savedAsNewBesideTicked(plan, question, onePerson)
  if (Option.isSome(into) && Arr.isNonEmptyReadonlyArray(onePerson)) {
    return Either.right({
      onePerson: Option.some(
        OnePerson.IntoExistingRecord({ records: onePerson, existing: into.value })
      ),
      savedAsNew,
    })
  }
  if (onePerson.length < 2) {
    return Either.right({
      onePerson: Option.none(),
      savedAsNew: SamePersonQuestion.stillUndecidedOf(plan, question).map(keyOf),
    })
  }
  const answeredOn = planToAnswerOn(plan, question, onePerson)
  const recordsToCombine = Option.getOrThrow(recordsToCombineOf(answeredOn, onePerson))
  return Either.map(synthesizedCombinationOf(answeredOn, recordsToCombine), (combination) => ({
    onePerson: Option.some(
      OnePerson.CombinedAsNew({
        ...recordsToCombine,
        editOfTerminal: editOfTerminalFrom(combination, combination.synthesized),
      })
    ),
    savedAsNew,
  }))
}

/** `plan` with `question` answered as {@link answerOf} answers it. */
const answered = (
  plan: ImportPlan.Type,
  question: SamePersonQuestion.Type,
  onePerson: readonly RecordKey.Type[],
  into: Option.Option<FhirResourceWithId>
): Either.Either<ImportPlan.Type, unknown> =>
  Either.flatMap(answerOf(plan, question, onePerson, into), (answer) =>
    applySamePersonAnswer(plan, answer)
  )

/** The server record of `question` that `where` picks, by its position among `None`, for a combination saved as new, then those offered. */
const intoOfferedAt = (
  question: SamePersonQuestion.Type,
  where: number
): Option.Option<FhirResourceWithId> =>
  Arr.get(
    question.existingRecordsOffered,
    (where % (question.existingRecordsOffered.length + 1)) - 1
  )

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
            isIntoExisting: fc.boolean(),
          })
        }),
        ({ generated, fileSetRecords, reordered, saidToBeOne, isIntoExisting }) => {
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
                    pickedBy(question, (file) => saidToBeOne.includes(file)),
                    Option.filter(
                      Arr.head(
                        Arr.sort(
                          question.existingRecordsOffered,
                          Order.mapInput(Order.string, ({ id }: FhirResourceWithId) => id)
                        )
                      ),
                      () => isIntoExisting
                    )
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

/** A reviewer's step: what they do, to the record at `index` or the question it picks, and which way. */
interface Step {
  readonly act:
    | 'saveAsNew'
    | 'dontAdd'
    | 'reset'
    | 'pickExisting'
    | 'combine'
    | 'answer'
    | 'takeBack'
  readonly index: number
  readonly option: number
  readonly where: number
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
    'answer',
    'takeBack'
  ),
  index: fc.nat({ max: 20 }),
  option: fc.nat({ max: 31 }),
  where: fc.nat({ max: 3 }),
})

/** `plan` after `step`; `plan` itself when the machine would refuse it. */
const afterStep = (plan: ImportPlan.Type, { act, index, option, where }: Step): ImportPlan.Type => {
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
  if (act === 'takeBack') return takeBackSamePersonAnswer(plan, question)
  const onePerson = question.records
    .filter((_, position) => isPickedByOption(position))
    .map(({ entry: asked }) => keyOf(asked))
  return Either.getOrElse(
    answered(plan, question, onePerson, intoOfferedAt(question, where)),
    () => plan
  )
}

/** Whether the record at `position` is picked by `mask`, a number read as bits. */
const isPickedByMask = (mask: number, position: number): boolean =>
  Math.floor(mask / 2 ** position) % 2 === 1

/** The literal the record of `fileSetRecord` is written under in `plan`, its terminal record's or the server record's; `None` when it is not added. */
const literalWhereAddedIn = (
  plan: ImportPlan.Type,
  fileSetRecord: FileSetRecord.Type
): Option.Option<string> =>
  pipe(
    ImportPlan.get(plan, keyOf(fileSetRecord)),
    Option.flatMap((entry) => ImportPlan.idIfAdded(plan, entry)),
    Option.map((id) => `${fileSetRecord.resource.resourceType}/${id}`)
  )

/**
 * Where each result of `generated` should land in `plan`: on the person its
 * own file holds or names; for one by a card number in a file that holds
 * nobody, on the one literal every Patient carrying that number is written
 * under. `None` where it should land on nobody: that person, or one of
 * those, is not added, or they are written under several.
 */
const expectedLandingsIn = (
  plan: ImportPlan.Type,
  { people, results }: GeneratedPeople
): readonly (readonly [FileSetRecord.Type, Option.Option<string>])[] =>
  results.map((result) => {
    const ownPerson = people.find((person) =>
      Equal.equals(FileSetMember.takenFrom(person), FileSetMember.takenFrom(result))
    )
    if (ownPerson !== undefined) return [result, literalWhereAddedIn(plan, ownPerson)] as const
    const card =
      result.resource.resourceType === 'Observation'
        ? result.resource.subject?.identifier?.value
        : undefined
    const holders = people.filter(
      (person) =>
        person.resource.resourceType === 'Patient' &&
        person.resource.identifier.some(({ value }) => value === card)
    )
    const landings = Option.all(holders.map((holder) => literalWhereAddedIn(plan, holder)))
    return [
      result,
      Option.flatMap(landings, (literals) => onlyElement(Arr.dedupe(literals))),
    ] as const
  })

/** A tick mask ({@link isPickedByMask}) that ticks every record a question can ask about. */
const ALL_TICKED = 2 ** 6 - 1

/** The questions of `plan` with a record that still waits for the answer. */
const openQuestionsOf = (plan: ImportPlan.Type): readonly SamePersonQuestion.Type[] =>
  SamePersonQuestion.questionsOf(plan).filter(
    (question) => SamePersonQuestion.stillUndecidedOf(plan, question).length > 0
  )

describe('Same-person questions, whatever the reviewer did before', () => {
  it('should accept any ticks of an open question, put on one record only those ticked together, and land each result on its own file’s person, else on the one record a number names, else on nobody', () => {
    fc.assert(
      fc.property(
        generatedPeopleArbitrary,
        fc.array(stepArbitrary, { maxLength: 8 }),
        fc.nat(),
        fc.oneof(fc.constant(ALL_TICKED), fc.nat({ max: ALL_TICKED })),
        fc.nat({ max: 3 }),
        (generated, steps, questionIndex, tickMask, where) => {
          // Arrange — the last plan along the steps with a question open
          const plans = Arr.scan(
            steps,
            planOnServer([...generated.people, ...generated.results], generated.heldByName),
            afterStep
          )
          const lastOpen = Arr.findLast(plans, (plan) => openQuestionsOf(plan).length > 0)
          if (Option.isNone(lastOpen)) return
          const plan = lastOpen.value
          const openQuestions = openQuestionsOf(plan)
          const question = openQuestions[questionIndex % openQuestions.length]
          if (question === undefined) return
          const ticked = SamePersonQuestion.stillAskedAboutOf(plan, question)
            .filter((_, position) => isPickedByMask(tickMask, position))
            .map(({ entry }) => keyOf(entry))
          const into = Option.filter(intoOfferedAt(question, where), () => ticked.length > 0)
          const isKeptSeparate = Option.isNone(into) && ticked.length < 2
          const stillAsked = (inPlan: ImportPlan.Type): number =>
            SamePersonQuestion.questionsOf(inPlan).flatMap((asked) =>
              SamePersonQuestion.stillAskedAboutOf(inPlan, asked)
            ).length
          /** Where the record under `key` is written in `inPlan`, or which record it is one with, by its terminal record's designation. */
          const placeIn = (inPlan: ImportPlan.Type, key: RecordKey.Type): Option.Option<string> =>
            Option.flatMap(ImportPlan.get(inPlan, key), (entry) =>
              Option.orElse(
                Option.map(
                  ImportPlan.idIfAdded(inPlan, entry),
                  (id) => `${entry.record.resource.resourceType}/${id}`
                ),
                () =>
                  Option.map(
                    ImportPlan.terminalEntryOf(inPlan, entry),
                    (terminal) => `one with ${RecordDesignation.designationOf(terminal)}`
                  )
              )
            )

          /** Whether two places are one: both known, and equal. */
          const isOnOneRecord = (
            first: Option.Option<string>,
            second: Option.Option<string>
          ): boolean =>
            Option.isSome(first) && Option.getEquivalence(Equivalence.string)(first, second)

          /** Whether the record under `key` is one of those said to be one: ticked, one with a ticked record already, or in the server record they go into already. */
          const isSaidToBeOne = (key: RecordKey.Type): boolean =>
            !isKeptSeparate &&
            (ticked.some(
              (tickedKey) =>
                RecordKeyed.sameKey(tickedKey, key) ||
                isOnOneRecord(placeIn(plan, tickedKey), placeIn(plan, key))
            ) ||
              isOnOneRecord(
                Option.map(into, ({ resourceType, id }) => `${resourceType}/${id}`),
                placeIn(plan, key)
              ))

          // Act
          const answer = answerOf(plan, question, ticked, into)
          const after = Either.flatMap(answer, (given) => applySamePersonAnswer(plan, given))

          // Assert
          const keys = question.records.map(({ entry }) => keyOf(entry))
          const resolution = Either.map(after, resolutionOf)
          expect(
            Either.map(Either.all([after, resolution]), ([answeredPlan, answeredResolution]) => ({
              asksOfFewer: stillAsked(answeredPlan) < stillAsked(plan),
              isAnotherDecision:
                ImportPlan.keysToDecide(answeredPlan).length > ImportPlan.keysToDecide(plan).length,
              isOpenWhenKeptSeparate:
                isKeptSeparate &&
                SamePersonQuestion.stillUndecidedOf(answeredPlan, question).length > 0,
              refusal: Either.map(answer, (given) => answerRefusalOf(plan, given)),
              joinedUnticked: keys.flatMap((first, position) =>
                keys
                  .slice(position + 1)
                  .filter(
                    (second) =>
                      isOnOneRecord(placeIn(answeredPlan, first), placeIn(answeredPlan, second)) &&
                      !(isSaidToBeOne(first) && isSaidToBeOne(second)) &&
                      !isOnOneRecord(placeIn(plan, first), placeIn(plan, second))
                  )
              ),
              landings: expectedLandingsIn(answeredPlan, generated).map(([result, expected]) => {
                const landed = resolvedOf(answeredResolution, result).resolvedReferences.map(
                  ({ reference }) => reference.reference
                )
                return Option.match(expected, {
                  onSome: (literal) => landed.every((reference) => reference === literal),
                  onNone: () =>
                    landed.every(
                      (reference) =>
                        !generated.people.some((person) =>
                          Option.contains(literalWhereAddedIn(answeredPlan, person), reference)
                        )
                    ),
                })
              }),
            }))
          ).toEqual(
            Either.right({
              asksOfFewer: true,
              isAnotherDecision: false,
              isOpenWhenKeptSeparate: false,
              refusal: Either.right(Option.none()),
              joinedUnticked: [],
              landings: generated.results.map(() => true),
            })
          )
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
