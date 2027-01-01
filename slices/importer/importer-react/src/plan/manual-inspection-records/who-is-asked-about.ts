/**
 * Who is asked about: which records of the plan a same-person question's
 * card asks about, which it lists beside them as decided elsewhere, which it
 * says the answer of, and which have a card of their own.
 *
 * @packageDocumentation
 */
import {
  type ImportPlan,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
  SamePersonQuestion,
} from '@wildflowerhealthio/importer-core/domain'
import {
  CombinedRecords,
  isTakenBackWithAnswersTo,
  type RecordReview,
  type Review,
} from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option } from 'effect'

type Question = SamePersonQuestion.Type
type RecordAskedAbout = SamePersonQuestion.RecordAskedAbout

/** The review a question's card is read off: the instant a name in use is judged at, the file sets that say which files a record is from, the plan, and its combinations. */
type ReviewOfQuestion = Pick<Review, 'readAt' | 'fileSets' | 'plan' | 'combinedRecords'>

/** Whether the record of `entry` is in a combination: combined into another record, or with others combined into it. */
const isInCombination = ({ combinedRecords }: ReviewOfQuestion, entry: PlanEntry.Type): boolean =>
  RecordReviewed.isCombinedIntoIncoming(entry) ||
  CombinedRecords.otherConstituentsOf(combinedRecords, RecordKeyed.keyOf(entry)).length > 0

/** The record of `records` under `key`. */
const recordUnder = (
  records: readonly RecordAskedAbout[],
  key: RecordKey.Type
): Option.Option<RecordAskedAbout> =>
  Arr.findFirst(records, ({ entry }) => RecordKeyed.sameKey(entry, key))

/**
 * The records of a question's card by what is left to do, each in the
 * question's order.
 *
 * - `askedAbout`: those the plan still asks about
 *   (`SamePersonQuestion.stillAskedAboutOf`), the only ones that can be
 *   ticked.
 * - `listed`: those the card lists to tick while it is open: `askedAbout`,
 *   and beside them each record decided elsewhere, which taking back the
 *   question's answers does not take back (`isTakenBackWithAnswersTo`): one
 *   that goes to an existing record by its identifier, one decided on its
 *   own card, and one combined into a record outside the question.
 * - `answered`: the rest, which the card says the answer of, each taken back
 *   with it. Once none waits for the answer
 *   (`SamePersonQuestion.stillUndecidedOf`), every record.
 */
interface RecordsOnCard {
  readonly askedAbout: readonly RecordAskedAbout[]
  readonly listed: readonly RecordAskedAbout[]
  readonly answered: readonly RecordAskedAbout[]
}

/** The records of `question`'s card by what is left to do ({@link RecordsOnCard}). */
const recordsOnCardOf = (review: ReviewOfQuestion, question: Question): RecordsOnCard => {
  if (SamePersonQuestion.stillUndecidedOf(review.plan, question).length === 0) {
    return { askedAbout: [], listed: [], answered: question.records }
  }
  const stillAsked = SamePersonQuestion.stillAskedAboutOf(review.plan, question)
  const isAskedAbout = ({ entry }: RecordAskedAbout): boolean =>
    Option.isSome(recordUnder(stillAsked, RecordKeyed.keyOf(entry)))
  const isTakenBack = isTakenBackWithAnswersTo(review.plan, question)
  const [answered, listed] = Arr.partition(
    question.records,
    (record) => isAskedAbout(record) || !isTakenBack(record.entry)
  )
  return { askedAbout: listed.filter(isAskedAbout), listed, answered }
}

/**
 * Whether the record `recordReview` is of, in `plan`, has a card of its own.
 *
 * - A record of a same-person question combined into another has none: that
 *   question's card, or the card of the record it is combined into, says
 *   where it goes.
 * - Any other has one when taking back its question's answers would not
 *   take it back (`isTakenBackWithAnswersTo`): not one decided by the
 *   answer, nor one in a combination with another record of the question,
 *   nor one that goes into the server record a record decided by the answer
 *   goes into, which the answer sent there with it.
 * - The record others of a question are combined into, which the take-back
 *   would take back, has one only while the server may hold one of them
 *   (`SamePersonQuestion.hasUncertainServerMatch`) and it is not saved as
 *   new: combining by hand leaves which server record they all are to ask
 *   there, where an answer says it.
 *
 * @remarks
 * Where the plan cannot tell an answer's choice from one made on a record's
 * own card, it reads as the answer's, as taking the answer back does: a
 * record others of its question are combined into, saved as new on its own
 * card, and a record sent on its own card into the server record an answer
 * sent others into. That card goes, and the question's card says where
 * they go. A record in a combination with no other record of its question
 * is never read so: its card stays, and the question's card never says it
 * was answered.
 */
const hasCardOfItsOwn = (
  plan: ImportPlan.Type,
  { entry, otherConstituents }: RecordReview
): boolean =>
  SamePersonQuestion.questionAskingAbout(plan, RecordKeyed.keyOf(entry)).pipe(
    Option.map((question) => {
      if (RecordReviewed.isCombinedIntoIncoming(entry)) return false
      if (!isTakenBackWithAnswersTo(plan, question)(entry)) return true
      return (
        otherConstituents.length > 0 &&
        [entry, ...otherConstituents].some(SamePersonQuestion.hasUncertainServerMatch) &&
        !isSavedAsNew(entry)
      )
    }),
    Option.getOrElse(() => true)
  )

/** Whether the record of `entry` is saved as new, by its own choice. */
const isSavedAsNew = (entry: PlanEntry.Type): boolean =>
  Option.exists(RecordReviewed.effectiveChoiceOf(entry), RecordChoice.is('SaveAsNewRecord'))

/** Whether the record of `entry` goes to an existing record by its identifier, and so is in no combination (`PlanEntry.hasIdentityMatchThatMayBeItsOwn`). */
const goesToExistingByIdentifier = ({ entry }: RecordAskedAbout): boolean =>
  PlanEntry.hasIdentityMatchThatMayBeItsOwn(entry)

export {
  goesToExistingByIdentifier,
  hasCardOfItsOwn,
  isInCombination,
  recordsOnCardOf,
  recordUnder,
}
export type { Question, RecordAskedAbout, RecordsOnCard, ReviewOfQuestion }
