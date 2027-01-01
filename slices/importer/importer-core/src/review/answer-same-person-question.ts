/**
 * Answering a same-person question: the plan once the reviewer says which
 * of the records asked about are one person.
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Either, HashSet, Option, pipe } from 'effect'

import {
  ImportPlan,
  RecordChoice,
  type RecordKey,
  RecordReviewed,
  SamePersonQuestion,
} from '../domain/index.ts'
import {
  combineIncomingRecords,
  type RecordsToCombine,
  recordsToCombineOf,
} from './combine-incoming-records.ts'
import {
  editOfTerminalFrom,
  type SynthesizedCombination,
  synthesizedCombinationOf,
} from './synthesize-combined-resource.ts'

/** The records of `onePerson` combined: which is kept, and the record they make as built from them. */
interface OnePersonCombined {
  readonly recordsToCombine: RecordsToCombine
  readonly combination: SynthesizedCombination
}

/**
 * `plan` with each record the question asks about that the answer it holds
 * combines, or one that combines `keysToCombine` would, saved as new and
 * unedited, and each with no choice yet saved as new. Anyone else is a
 * person of their own before and after: what the reviewer chose for them,
 * and their edit, stay.
 */
const withEachOnTheirOwn = (
  plan: ImportPlan.Type,
  { question, answer }: SamePersonQuestion.QuestionInPlan,
  keysToCombine: readonly RecordKey.Type[]
): ImportPlan.Type => {
  const combined = [...SamePersonQuestion.keysCombinedBy(answer), ...keysToCombine]
  const withoutChoice = question.recordKeys.filter((key) =>
    Option.exists(ImportPlan.get(plan, key), ({ chosen }) => Option.isNone(chosen))
  )
  return ImportPlan.clearEdits(
    ImportPlan.choose(plan, [...combined, ...withoutChoice], RecordChoice.SaveAsNewRecord()),
    combined
  )
}

/** The records of `onePerson` combined, in `eachOnTheirOwn`, a plan that has each on their own ({@link withEachOnTheirOwn}); `None` for fewer than two. */
const combinedIn = (
  eachOnTheirOwn: ImportPlan.Type,
  onePerson: readonly RecordKey.Type[]
): Option.Option<OnePersonCombined> =>
  Option.flatMap(recordsToCombineOf(eachOnTheirOwn, onePerson), (recordsToCombine) =>
    Option.map(
      Either.getRight(synthesizedCombinationOf(eachOnTheirOwn, recordsToCombine)),
      (combination) => ({ recordsToCombine, combination })
    )
  )

/**
 * The record those of `onePerson`, records `questionInPlan` asks about,
 * make together, as built from them: what the card shows under the ticks
 * before any edit. `None` for fewer than two. It changes nothing in `plan`.
 */
const combinedRecordOf = (
  plan: ImportPlan.Type,
  questionInPlan: SamePersonQuestion.QuestionInPlan,
  onePerson: readonly RecordKey.Type[]
): Option.Option<OnePersonCombined> =>
  combinedIn(withEachOnTheirOwn(plan, questionInPlan, onePerson), onePerson)

/**
 * `plan` with the question that asks about the record under `key` answered
 * `answer`, and the choices of the records it asks about written from it:
 *
 * - the first of `onePerson` in merge order is saved as new, edited to the
 *   combined record: `editOfCombined`, else as built
 *   ({@link combinedRecordOf});
 * - the others of `onePerson` are combined into it;
 * - everyone else asked about is a person of their own: saved as new, unless
 *   the reviewer chose otherwise for them.
 *
 * So to change an answer is to answer again: nothing is taken back, and no
 * answer before it leaves a trace.
 *
 * @param key - A record the question asks about
 * @returns `None` when no question of `plan` asks about `key`, when one of
 *   `onePerson` is not asked about by it, and when they cannot be combined
 */
const answerSamePersonQuestion = (
  plan: ImportPlan.Type,
  key: RecordKey.Type,
  answer: SamePersonQuestion.Answer
): Option.Option<ImportPlan.Type> =>
  Option.gen(function* () {
    const { onePerson, editOfCombined } = answer
    const questionInPlan = yield* Option.filter(
      ImportPlan.samePersonQuestionAbout(plan, key),
      ({ question }) => onePerson.every((ticked) => SamePersonQuestion.asksAbout(question, ticked))
    )
    const keysToCombine = SamePersonQuestion.keysCombinedBy(answer)
    const eachOnTheirOwn = withEachOnTheirOwn(plan, questionInPlan, keysToCombine)
    const answered =
      keysToCombine.length === 0
        ? eachOnTheirOwn
        : yield* pipe(
            combinedIn(eachOnTheirOwn, keysToCombine),
            Option.flatMap(({ recordsToCombine, combination }) => {
              const combinedRecord: FhirResource = Option.getOrElse(
                editOfCombined,
                () => combination.synthesized
              )
              return Either.getRight(
                combineIncomingRecords(eachOnTheirOwn, {
                  ...recordsToCombine,
                  editOfTerminal: editOfTerminalFrom(combination, combinedRecord),
                })
              )
            })
          )
    return ImportPlan.withSamePersonAnswer(answered, key, answer)
  })

/** `plan` with the choices the answer to one of its questions makes ({@link answerSamePersonQuestion}); `plan` as it is when that answer is refused. */
const withAnswerApplied = (
  plan: ImportPlan.Type,
  { question, answer }: SamePersonQuestion.QuestionInPlan
): ImportPlan.Type =>
  Arr.head(question.recordKeys).pipe(
    Option.flatMap((key) => answerSamePersonQuestion(plan, key, answer)),
    Option.getOrElse(() => plan)
  )

/**
 * `plan`, as suggested, with the choices each of its questions' answers
 * makes ({@link withAnswerApplied}): how a review starts, each
 * question answered as presumed and waiting to be confirmed.
 */
const withAnswersApplied = (plan: ImportPlan.Type): ImportPlan.Type =>
  Arr.reduce(plan.samePersonQuestions, plan, withAnswerApplied)

/**
 * The keys of the records whose own edit, made in their sheet, is in
 * `before` and not in `after`, the plan once the question about the record
 * under `key` is answered:
 *
 * - each edited record the answer newly combines, which the answer in
 *   `before` did not;
 * - each record whose edit started from what a record the answer changes
 *   brought to an existing record (`ImportPlan.keysWithEditRemoved`).
 *
 * @remarks
 * The combined record is an edit of its first record, as built or as the
 * reviewer edited it. That one is the answer's (`editOfCombined`), and is
 * not among these: who changes the ticks says what becomes of it. And a
 * record it combines first can hold that edit in place of its own, so the
 * two plans alone do not say that its own is gone.
 */
const editsRemovedByAnswer = ({
  before,
  after,
  key,
}: {
  readonly before: ImportPlan.Type
  readonly after: ImportPlan.Type
  readonly key: RecordKey.Type
}): readonly RecordKey.Type[] => {
  const keysCombinedIn = (plan: ImportPlan.Type): readonly RecordKey.Type[] =>
    Option.match(ImportPlan.samePersonQuestionAbout(plan, key), {
      onNone: () => [],
      onSome: ({ answer }) => SamePersonQuestion.keysCombinedBy(answer),
    })
  const combinedBefore = HashSet.fromIterable(keysCombinedIn(before))
  const editedAndNowCombined = keysCombinedIn(after).filter((combined) =>
    Option.exists(ImportPlan.get(before, combined), RecordReviewed.isEdited)
  )
  return Arr.dedupe([
    ...editedAndNowCombined,
    ...ImportPlan.keysWithEditRemoved({ before, after }),
  ]).filter((removed) => !HashSet.has(combinedBefore, removed))
}

export { answerSamePersonQuestion, combinedRecordOf, editsRemovedByAnswer, withAnswersApplied }
export type { OnePersonCombined }
