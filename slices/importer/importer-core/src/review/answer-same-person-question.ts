/**
 * Answering a same-person question: the plan once the reviewer says which
 * of the records asked about are one person.
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Either, Option, pipe } from 'effect'

import { ImportPlan, RecordChoice, type RecordKey, SamePersonQuestion } from '../domain/index.ts'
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

/** Those of `onePerson` an answer combines: all of them, or none for one ticked alone, who is saved on their own. */
const combinedBy = (onePerson: readonly RecordKey.Type[]): readonly RecordKey.Type[] =>
  onePerson.length > 1 ? onePerson : []

/**
 * `plan` with every record `question` asks about saved as new and unedited,
 * but for the edits of those neither `plan`'s answer nor `onePerson`
 * combines ({@link combinedBy}): each such edit is of a person saved on
 * their own, before and after.
 */
const withEachSavedAsNew = (
  plan: ImportPlan.Type,
  { question, answer }: SamePersonQuestion.QuestionInPlan,
  onePerson: readonly RecordKey.Type[]
): ImportPlan.Type =>
  [
    ...combinedBy(onePerson),
    ...Option.match(answer, {
      onNone: () => [],
      onSome: (before) => combinedBy(before.onePerson),
    }),
  ].reduce(
    (unedited, key) => ImportPlan.setEdit(unedited, key, Option.none()),
    ImportPlan.choose(plan, question.recordKeys, RecordChoice.SaveAsNewRecord())
  )

/** The records of `onePerson` combined, in `eachSavedAsNew`, a plan that saves each as new; `None` for fewer than two. */
const combinedIn = (
  eachSavedAsNew: ImportPlan.Type,
  onePerson: readonly RecordKey.Type[]
): Option.Option<OnePersonCombined> =>
  Option.flatMap(recordsToCombineOf(eachSavedAsNew, onePerson), (recordsToCombine) =>
    Option.map(
      Either.getRight(synthesizedCombinationOf(eachSavedAsNew, recordsToCombine)),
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
  combinedIn(withEachSavedAsNew(plan, questionInPlan, onePerson), onePerson)

/**
 * `plan` with the question that asks about `answer`'s records answered, and
 * the choice of every record it asks about written again from `answer`,
 * whatever each was:
 *
 * - the first of `onePerson` in merge order is saved as new, edited to the
 *   combined record: `editOfCombined`, else as built
 *   ({@link combinedRecordOf});
 * - the others of `onePerson` are combined into it;
 * - everyone else asked about is saved as new.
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
    const eachSavedAsNew = withEachSavedAsNew(plan, questionInPlan, onePerson)
    const answered =
      onePerson.length < 2
        ? eachSavedAsNew
        : yield* pipe(
            combinedIn(eachSavedAsNew, onePerson),
            Option.flatMap(({ recordsToCombine, combination }) => {
              const combinedRecord: FhirResource = Option.getOrElse(
                editOfCombined,
                () => combination.synthesized
              )
              return Either.getRight(
                combineIncomingRecords(eachSavedAsNew, {
                  ...recordsToCombine,
                  editOfTerminal: editOfTerminalFrom(combination, combinedRecord),
                })
              )
            })
          )
    return ImportPlan.withSamePersonAnswer(answered, key, answer)
  })

export { answerSamePersonQuestion, combinedRecordOf }
export type { OnePersonCombined }
