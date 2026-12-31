/**
 * The same-person questions of an import with no reviewer: its caller says
 * who is one person, or that it cannot say.
 *
 * @packageDocumentation
 */
import { Array as Arr, Either, Option } from 'effect'

import { ImportPlan, type RecordKey, RecordKeyed, SamePersonQuestion } from '../domain/index.ts'
import {
  applySamePersonAnswer,
  editOfTerminalFrom,
  OnePerson,
  planToAnswerOn,
  recordsToCombineOf,
  type SamePersonAnswer,
  synthesizedCombinationOf,
} from '../review/index.ts'

/**
 * Who is one person: the keys of the records of `question` to combine, or
 * none of them to keep every record separate. `None` when it cannot be said,
 * and the records then stay undecided.
 */
type AnswerSamePersonQuestion = (
  question: SamePersonQuestion.Type
) => Option.Option<readonly RecordKey.Type[]>

/** Says who is one person of no question, so an import that meets one writes nothing. */
const leftUnanswered: AnswerSamePersonQuestion = () => Option.none()

/** Says that the records ticked at first are one person (`SamePersonQuestion.tickedAtFirstOf`), and leaves a question with none ticked unanswered. */
const asTickedAtFirst: AnswerSamePersonQuestion = ({ tickedAtFirst }) =>
  Option.liftPredicate(tickedAtFirst, Arr.isNonEmptyReadonlyArray)

/** Says that no two records are one person, so each is saved as new: for a caller that knows each of its records is a person's own. */
const everyoneSeparate: AnswerSamePersonQuestion = () => Option.some([])

/**
 * The answer that combines the records of `question` under `keys` as new
 * with what the reviewer would be shown to accept, unedited
 * (`synthesizedCombinationOf`). `None` when they cannot be combined: fewer
 * than two of the plan, one that goes to a server record, or records that
 * make no resource together, whose content would be lost. `None` too when
 * the server may hold one of them (`SamePersonQuestion.hasUncertainServerMatch`):
 * saving them as new says they are none of what it holds, which is a
 * reviewer's to say.
 */
const answerCombining = (
  plan: ImportPlan.Type,
  question: SamePersonQuestion.Type,
  keys: readonly RecordKey.Type[]
): Option.Option<SamePersonAnswer> =>
  Option.gen(function* () {
    yield* Option.liftPredicate(keys, (ofOnePerson) =>
      Arr.filterMap(ofOnePerson, (key) => ImportPlan.get(plan, key)).every(
        (entry) => !SamePersonQuestion.hasUncertainServerMatch(entry)
      )
    )
    const answeredOn = planToAnswerOn(plan, question, keys)
    const recordsToCombine = yield* recordsToCombineOf(answeredOn, keys)
    const synthesizedCombination = yield* Option.filter(
      Either.getRight(synthesizedCombinationOf(answeredOn, recordsToCombine)),
      ({ isCombined }) => isCombined
    )
    return {
      onePerson: Option.some(
        OnePerson.CombinedAsNew({
          ...recordsToCombine,
          editOfTerminal: editOfTerminalFrom(
            synthesizedCombination,
            synthesizedCombination.synthesized
          ),
        })
      ),
      savedAsNew: SamePersonQuestion.savedAsNewBesideTicked(plan, question, keys),
    }
  })

/** The answer that keeps every record of `question` still undecided separate. */
const answerKeepingSeparate = (
  plan: ImportPlan.Type,
  question: SamePersonQuestion.Type
): SamePersonAnswer => ({
  onePerson: Option.none(),
  savedAsNew: SamePersonQuestion.stillUndecidedOf(plan, question).map(RecordKeyed.keyOf),
})

/**
 * `plan` with each of its questions answered as `answerSamePersonQuestion`
 * says. One it cannot say, or whose records cannot be combined as it says,
 * changes nothing, so its records stay undecided.
 */
const withQuestionsAnswered = (
  plan: ImportPlan.Type,
  answerSamePersonQuestion: AnswerSamePersonQuestion
): ImportPlan.Type => {
  const withQuestionAnswered = (
    answeredSoFar: ImportPlan.Type,
    question: SamePersonQuestion.Type
  ): ImportPlan.Type =>
    answerSamePersonQuestion(question).pipe(
      Option.flatMap((keysOfOnePerson) =>
        Arr.isNonEmptyReadonlyArray(keysOfOnePerson)
          ? answerCombining(answeredSoFar, question, keysOfOnePerson)
          : Option.some(answerKeepingSeparate(answeredSoFar, question))
      ),
      Option.flatMap((answer) => Either.getRight(applySamePersonAnswer(answeredSoFar, answer))),
      Option.getOrElse(() => answeredSoFar)
    )
  return Arr.reduce(SamePersonQuestion.questionsOf(plan), plan, withQuestionAnswered)
}

export { asTickedAtFirst, everyoneSeparate, leftUnanswered, withQuestionsAnswered }
export type { AnswerSamePersonQuestion }
