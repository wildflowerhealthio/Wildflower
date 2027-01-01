/**
 * Answering a same-person question: the plan once the reviewer says which
 * of the records asked about are one person.
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Either, HashSet, Option, pipe } from 'effect'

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

/** The records the answer `questionInPlan` holds combines; none before it is answered. */
const keysCombinedNow = ({
  answer,
}: SamePersonQuestion.QuestionInPlan): readonly RecordKey.Type[] =>
  Option.match(answer, { onNone: () => [], onSome: SamePersonQuestion.keysCombinedBy })

/**
 * `plan` with every record the question asks about saved as new, and those
 * combined by the answer it holds or by one that combines `keysToCombine`
 * unedited. The edit of anyone else is of a person saved on their own
 * before and after, and stays.
 */
const withEachSavedAsNew = (
  plan: ImportPlan.Type,
  questionInPlan: SamePersonQuestion.QuestionInPlan,
  keysToCombine: readonly RecordKey.Type[]
): ImportPlan.Type =>
  ImportPlan.clearEdits(
    ImportPlan.choose(plan, questionInPlan.question.recordKeys, RecordChoice.SaveAsNewRecord()),
    [...keysCombinedNow(questionInPlan), ...keysToCombine]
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
    const keysToCombine = SamePersonQuestion.keysCombinedBy(answer)
    const eachSavedAsNew = withEachSavedAsNew(plan, questionInPlan, keysToCombine)
    const answered =
      keysToCombine.length === 0
        ? eachSavedAsNew
        : yield* pipe(
            combinedIn(eachSavedAsNew, keysToCombine),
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

/**
 * The keys of the records whose edit, made in their own sheet, answering
 * `answer` removes: each edited one it combines that no answer before it
 * did.
 *
 * @remarks
 * The combined record is an edit of its first record, as built or as the
 * reviewer edited it. That one is the answer's (`editOfCombined`), and is
 * not among these: who changes the ticks says what becomes of it.
 */
const editsRemovedByAnswer = (
  plan: ImportPlan.Type,
  key: RecordKey.Type,
  answer: SamePersonQuestion.Answer
): readonly RecordKey.Type[] => {
  const combinedBefore = HashSet.fromIterable(
    ImportPlan.samePersonQuestionAbout(plan, key).pipe(
      Option.map(keysCombinedNow),
      Option.getOrElse(() => [])
    )
  )
  return SamePersonQuestion.keysCombinedBy(answer).filter(
    (ticked) =>
      !HashSet.has(combinedBefore, ticked) &&
      Option.exists(ImportPlan.get(plan, ticked), RecordReviewed.isEdited)
  )
}

export { answerSamePersonQuestion, combinedRecordOf, editsRemovedByAnswer }
export type { OnePersonCombined }
