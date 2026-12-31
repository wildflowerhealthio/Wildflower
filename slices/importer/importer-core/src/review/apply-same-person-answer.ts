/**
 * A same-person answer applied: the plan once it is said which of the
 * question's records are one person.
 *
 * @packageDocumentation
 */
import { type FhirResource, sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Either, Option } from 'effect'

import {
  ImportPlan,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
  SamePersonQuestion,
} from '../domain/index.ts'
import {
  combineIncomingRecords,
  CombineRefusal,
  type RecordsToCombine,
} from './combine-incoming-records.ts'

/**
 * An answer to a `SamePersonQuestion`: the choices it makes.
 *
 * - `combination`: the records said to be one, with the edit of the terminal
 *   one, made of what they all say (`synthesizedCombinationOf`,
 *   `editOfTerminalFrom`); `None` when all are kept separate.
 * - `savedAsNew`: the question's other records the answer covers: those
 *   `SamePersonQuestion.savedAsNewBesideTicked` gives beside a combination,
 *   or every one still undecided when all are kept separate.
 */
interface SamePersonAnswer {
  readonly combination: Option.Option<
    RecordsToCombine & { readonly editOfTerminal: Option.Option<FhirResource> }
  >
  readonly savedAsNew: readonly RecordKey.Type[]
}

/**
 * `plan` as `question` is answered on, when its records under `onePerson`
 * are said to be one person (none when all are kept separate): what was said
 * of who they are taken back.
 *
 * - Each record of the question that waits for its answer
 *   (`SamePersonQuestion.stillUndecidedOf`) and each of `onePerson` is taken
 *   out of the record it is combined into (`ImportPlan.reset`), whose edit is
 *   cleared: what the edit took from it is another person's from then on.
 * - Save as new or Don't add chosen for one of `onePerson` is cleared, so
 *   what becomes of that person is read from all of them alike
 *   (`combineIncomingRecords`). A server record chosen for one stays.
 *
 * @remarks
 * What to show for a combination is made from this plan
 * (`recordsToCombineOf`, `synthesizedCombinationOf`), as
 * {@link applySamePersonAnswer} applies the answer to it. It is `plan` itself,
 * but for the objects, while nothing was said yet.
 */
const planToAnswerOn = (
  plan: ImportPlan.Type,
  question: SamePersonQuestion.Type,
  onePerson: readonly RecordKey.Type[]
): ImportPlan.Type => {
  const entriesAnsweredFor = [
    ...SamePersonQuestion.stillUndecidedOf(plan, question),
    ...Arr.filterMap(onePerson, (key) => ImportPlan.get(plan, key)),
  ]
  const recordsTakenFrom = Arr.filterMap(entriesAnsweredFor, RecordReviewed.nextConstituentOf)
  const keysToTakeBack = [
    ...entriesAnsweredFor.filter(RecordReviewed.isCombinedIntoIncoming).map(RecordKeyed.keyOf),
    ...onePerson.filter((key) =>
      Option.exists(
        Option.flatMap(ImportPlan.get(plan, key), ({ chosen }) => chosen),
        (choice) => !RecordChoice.is('MergeIntoExistingRecord')(choice)
      )
    ),
  ]
  return Arr.reduce(recordsTakenFrom, ImportPlan.reset(plan, keysToTakeBack), (takenBack, key) =>
    ImportPlan.setEdit(takenBack, key, Option.none())
  )
}

/**
 * `plan` with a question answered: what was said of who its records are
 * taken back ({@link planToAnswerOn}), `combination` made
 * (`combineIncomingRecords`), then Save as new chosen for the records under
 * `savedAsNew` (`ImportPlan.choose`). It is all or nothing, so no question is
 * left half answered.
 *
 * @returns Why the records are not combined, when they are not: then none is
 *   saved as new either. A record both combined and saved as new is refused
 *   (`UndefinedForConstituents`), and so is one that goes into another server
 *   record than the first of the combination that goes into one
 *   (`GoesToExistingRecord`): they are not one person on the server.
 */
const applySamePersonAnswer = (
  plan: ImportPlan.Type,
  { combination, savedAsNew }: SamePersonAnswer
): Either.Either<ImportPlan.Type, CombineRefusal> =>
  Either.gen(function* () {
    const onePerson = Option.match(combination, {
      onNone: () => [],
      onSome: ({ terminal, otherConstituents }) => [terminal, ...otherConstituents],
    })
    const saidTwice = Arr.findFirst(savedAsNew, (key) =>
      onePerson.some((combined) => RecordKeyed.sameKey(combined, key))
    )
    if (Option.isSome(saidTwice)) {
      return yield* Either.left(
        CombineRefusal.UndefinedForConstituents({ record: saidTwice.value })
      )
    }
    const goesElsewhere = firstGoingToAnotherServerRecord(plan, onePerson)
    if (Option.isSome(goesElsewhere)) {
      return yield* Either.left(
        CombineRefusal.GoesToExistingRecord({ record: goesElsewhere.value })
      )
    }
    const answeredOn = Arr.reduce(
      SamePersonQuestion.questionsOf(plan).filter(({ records }) =>
        records.some(({ entry }) =>
          [...onePerson, ...savedAsNew].some((key) => RecordKeyed.sameKey(entry, key))
        )
      ),
      plan,
      (takenBack, question) => planToAnswerOn(takenBack, question, onePerson)
    )
    const combined = yield* Option.match(combination, {
      onNone: () => Either.right(answeredOn),
      onSome: (recordsToCombine) => combineIncomingRecords(answeredOn, recordsToCombine),
    })
    return ImportPlan.choose(combined, savedAsNew, RecordChoice.SaveAsNewRecord())
  })

/** The key of the first of the records under `keys` that merges into another server record than the first that merges into one. */
const firstGoingToAnotherServerRecord = (
  plan: ImportPlan.Type,
  keys: readonly RecordKey.Type[]
): Option.Option<RecordKey.Type> => {
  const merging = Arr.filterMap(keys, (key) =>
    Option.map(
      Option.flatMap(ImportPlan.get(plan, key), RecordReviewed.effectiveChoiceIfMergeIntoExisting),
      ({ existing }) => ({ key, existing })
    )
  )
  return Option.map(
    Arr.findFirst(
      merging,
      ({ existing }) => !sameStoredResource(existing, merging[0]?.existing ?? existing)
    ),
    ({ key }) => key
  )
}

export { applySamePersonAnswer, planToAnswerOn }
export type { SamePersonAnswer }
