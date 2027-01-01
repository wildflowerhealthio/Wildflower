/**
 * SKETCH, not working code. A plan once a same-person question is answered.
 *
 * @packageDocumentation
 */
import type { ImportPlan, SamePersonAnswer, SamePersonQuestion } from '../domain/index.ts'

/**
 * `plan` with `answer` stored on `question`, and the choice of every record
 * of the question written again from it, whatever each was before:
 *
 * - the first of `onePerson` in merge order: Save as new, its resource the
 *   combined record (`editOfCombined`, else as `synthesizedResourceOf` builds it);
 * - the others of `onePerson`: combined into that one;
 * - everyone else asked about: Save as new.
 *
 * So changing an answer is answering again. Nothing is taken back, and no
 * earlier tick leaves a trace.
 *
 * What holds after any event: the records of `onePerson` have the choices
 * the answer gives them. `ChoiceMade`, `RecordEditSet` and
 * `IncomingRecordsCombined` change nothing for one of them, nor for any
 * record of a question not answered yet: the card is where they change. A
 * record left unticked is an ordinary one saved as new, so the combine
 * dialog can still join two of those (twins with two files each).
 */
declare const answerSamePersonQuestion: (
  plan: ImportPlan.Type,
  question: SamePersonQuestion.Type,
  answer: SamePersonAnswer.Type
) => ImportPlan.Type

/** The one new event of the review machine. */
interface SamePersonQuestionAnswered {
  readonly question: SamePersonQuestion.Type
  readonly answer: SamePersonAnswer.Type
}

/*
 * Around it:
 *
 * - `Suggestion.Reason` gains `AskedWhetherSamePerson`, with no choice
 *   suggested, for every record of a question.
 * - `Suggestion.Reason` gains `MatchesRecordTheServerMayHold`, for a record
 *   with no server match in a group some of which has one. It is undecided,
 *   on its own card, which offers the server records matched to the others
 *   of its group, and Save as new.
 * - Reading the files again starts every question over (settled before).
 * - An import with no reviewer saves each as their own person, as today.
 */

export { answerSamePersonQuestion }
export type { SamePersonQuestionAnswered }
