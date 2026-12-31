/**
 * Who is asked about: which records of the plan a same-person question's
 * card asks about, which it lists beside them as decided elsewhere, which it
 * says the answer of, and which have a card of their own.
 *
 * @packageDocumentation
 */
import { type FhirResourceWithId, sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import {
  ImportPlan,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
  SamePersonQuestion,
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
 *   and beside them each record decided elsewhere, not by the question, in
 *   no combination and not where the answer sent others: one that goes to
 *   an existing record by its identifier, and one decided on its own card.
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
      (!SamePersonQuestion.isDecidedByAnswer(record.entry) &&
        !isInCombination(review, record.entry) &&
        !goesWhereItsAnswerSends(review.plan, question, record.entry))
  )
  return { askedAbout: listed.filter(isAskedAbout), listed, answered }
}

/**
 * Whether the record `recordReview` is of, in `plan`, has a card of its own.
 *
 * - A record of a same-person question combined into another has none: that
 *   question's card says where it goes.
 * - The record others of a question are combined into has one only while
 *   the server may hold one of them (`SamePersonQuestion.hasUncertainServerMatch`)
 *   and it is not saved as new: combining by hand leaves which server record
 *   they all are to ask there, where an answer says it.
 * - One that goes into the server record a record decided by its question's
 *   answer goes into has none: the answer sent them there together.
 * - Any other has one when it is not decided by its question's answer
 *   (`SamePersonQuestion.isDecidedByAnswer`).
 *
 * @remarks
 * Where the plan cannot tell an answer's choice from one made on a record's
 * own card, it reads as the answer's, as taking the answer back does
 * (`takeBackSamePersonAnswer`): a kept record saved as new on its own card,
 * and a record sent on its own card into the server record an answer sent
 * others into. That card goes, and the question's card says where they go.
 */
const hasCardOfItsOwn = (
  plan: ImportPlan.Type,
  { entry, otherConstituents }: RecordReview
): boolean =>
  SamePersonQuestion.questionAskingAbout(plan, RecordKeyed.keyOf(entry)).pipe(
    Option.map((question) => {
      if (RecordReviewed.isCombinedIntoIncoming(entry)) return false
      if (otherConstituents.length > 0) {
        return (
          [entry, ...otherConstituents].some(SamePersonQuestion.hasUncertainServerMatch) &&
          !isSavedAsNew(entry)
        )
      }
      return (
        !SamePersonQuestion.isDecidedByAnswer(entry) &&
        !goesWhereItsAnswerSends(plan, question, entry)
      )
    }),
    Option.getOrElse(() => true)
  )

/** Whether the record of `entry` is saved as new, by its own choice. */
const isSavedAsNew = (entry: PlanEntry.Type): boolean =>
  Option.exists(RecordReviewed.effectiveChoiceOf(entry), RecordChoice.is('SaveAsNewRecord'))

/** Whether the record of `entry`, one of `question`'s, goes into the server record a record decided by the question's answer goes into in `plan`. */
const goesWhereItsAnswerSends = (
  plan: ImportPlan.Type,
  question: Question,
  entry: PlanEntry.Type
): boolean =>
  Option.exists(existingGoneInto(plan, entry), (existing) =>
    question.records.some(
      ({ entry: other }) =>
        SamePersonQuestion.isDecidedByAnswer(other) &&
        Option.exists(existingGoneInto(plan, other), (otherExisting) =>
          sameStoredResource(existing, otherExisting)
        )
    )
  )

/** The server record the record of `entry` goes into in `plan`, alone or with the records combined into its own (`ImportPlan.terminalChoiceOf`). */
const existingGoneInto = (
  plan: ImportPlan.Type,
  entry: PlanEntry.Type
): Option.Option<FhirResourceWithId> =>
  Option.flatMap(ImportPlan.terminalChoiceOf(plan, entry), RecordChoice.existingRecordOf)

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
