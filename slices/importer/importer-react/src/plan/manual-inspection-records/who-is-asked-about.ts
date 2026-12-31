/**
 * Who is asked about: which records of the plan a same-person question's
 * card asks about, which it lists beside them as decided elsewhere, which it
 * says the answer of, and which have a card of their own.
 *
 * @packageDocumentation
 */
import {
  PlanEntry,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
  SamePersonQuestion,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import {
  CombinedRecords,
  type RecordReview,
  type Review,
} from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option } from 'effect'

type Question = SamePersonQuestion.Type
type RecordAskedAbout = SamePersonQuestion.RecordAskedAbout

/** The review a question's card is read off: the instant a name in use is judged at, the file sets that say which files a record is from, the plan, and its combinations. */
type ReviewOfQuestion = Pick<Review, 'readAt' | 'fileSets' | 'plan' | 'combinedRecords'>

/** Whether the record of `entry` waits, or waited, for a question's answer: it has no card and no row of its own. */
const isDecidedByQuestion = (entry: PlanEntry.Type): boolean =>
  Suggestion.matchesWithIncomingRecordsOf(entry.suggestion.reason).length > 0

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
 *   and beside them each record decided elsewhere, not by the question and
 *   in no combination: one that goes to an existing record by its
 *   identifier, and one decided on its own card.
 * - `answered`: the rest, which the card says the answer of. Once none waits
 *   for the answer (`SamePersonQuestion.stillUndecidedOf`), every record.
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
  const [answered, listed] = Arr.partition(
    question.records,
    (record) =>
      isAskedAbout(record) ||
      (!isDecidedByQuestion(record.entry) && !isInCombination(review, record.entry))
  )
  return { askedAbout: listed.filter(isAskedAbout), listed, answered }
}

/**
 * Whether the record `recordReview` is of has a card of its own: one not
 * decided by a question, and one that is but has server records it may be
 * (its `possibleMerges`), which only a record others are combined into has,
 * from those of them the server may hold. Which of those it is is asked
 * there, once who it is has been answered.
 */
const hasCardOfItsOwn = ({ entry, possibleMerges }: RecordReview): boolean =>
  !isDecidedByQuestion(entry) || possibleMerges.length > 0

/** Whether the record of `entry` goes to an existing record by its identifier, and so is in no combination (`PlanEntry.hasIdentityMatchThatMayBeItsOwn`). */
const goesToExistingByIdentifier = ({ entry }: RecordAskedAbout): boolean =>
  PlanEntry.hasIdentityMatchThatMayBeItsOwn(entry)

/**
 * The keys of the records whose choices are the question's answer, which
 * taking it back clears: each decided by the question, and each other
 * combined into another record.
 */
const keysDecidedByAnswer = (answered: readonly RecordAskedAbout[]): readonly RecordKey.Type[] =>
  answered
    .map(({ entry }) => entry)
    .filter((entry) => isDecidedByQuestion(entry) || RecordReviewed.isCombinedIntoIncoming(entry))
    .map(RecordKeyed.keyOf)

export {
  goesToExistingByIdentifier,
  hasCardOfItsOwn,
  isDecidedByQuestion,
  isInCombination,
  keysDecidedByAnswer,
  recordsOnCardOf,
  recordUnder,
}
export type { Question, RecordAskedAbout, RecordsOnCard, ReviewOfQuestion }
