/**
 * Question reading: what the card of a same-person question says and asks,
 * read off the question and the review: which of its records still wait for
 * an answer, why each is listed, which share a number though they are two
 * people's, and what was answered.
 *
 * @packageDocumentation
 */
import { MatchBasis } from '@wildflowerhealthio/fhir-r4/clients'
import {
  ImportPlan,
  IncomingResource,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
  SamePersonQuestion,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import {
  CombinedRecords,
  CombineRefusal,
  type RecordReview,
  type Review,
} from '@wildflowerhealthio/importer-core/review'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, Match, Option } from 'effect'

import * as CombinedRecordText from '../../wording/combined-record-text.ts'
import * as RecordText from '../../wording/record-text.ts'
import { rowTitleOf } from '../../wording/row-text.ts'
import {
  AnswerRefused,
  type DecidedTogetherText,
  differsFromText,
  LIKELY_ONES_TICKED_TEXT,
  noneTickedAsSeveralText,
  NONE_TICKED_AS_NOT_CLEAR_TEXT,
  noneTickedAsTwoDifferText,
  tickToUseExistingText,
  type WhatDiffers,
  WhoTheyAre,
  type SharedNumberOfTwoText,
  whyListedText,
} from '../../wording/same-person-question-text.ts'
import { sharedNumberNameOf, whatDiffersBetween } from './two-records-compared.ts'

type Question = SamePersonQuestion.Type
type RecordAskedAbout = SamePersonQuestion.RecordAskedAbout

/** The review the card is read off: the instant a name in use is judged at, the file sets that say which files a record is from, the plan, and its combinations. */
type ReviewOfQuestion = Pick<Review, 'readAt' | 'fileSets' | 'plan' | 'combinedRecords'>

/** Whether the record of `entry` waits, or waited, for a question's answer: it has no card and no row of its own. */
const isDecidedByQuestion = (entry: PlanEntry.Type): boolean =>
  Suggestion.matchesWithIncomingRecordsOf(entry.suggestion.reason).length > 0

/** Whether the record of `entry` is in a combination: combined into another record, or with others combined into it. */
const isInCombination = ({ combinedRecords }: ReviewOfQuestion, entry: PlanEntry.Type): boolean =>
  RecordReviewed.isCombinedIntoIncoming(entry) ||
  CombinedRecords.otherConstituentsOf(combinedRecords, RecordKeyed.keyOf(entry)).length > 0

/** The records of a question by what is left to do: those the card asks about, and those it says the answer of. */
interface RecordsByAnswer {
  readonly asked: readonly RecordAskedAbout[]
  readonly answered: readonly RecordAskedAbout[]
}

/**
 * The records of `question` the card asks about, and those already answered.
 * While any still waits (`SamePersonQuestion.stillUndecidedOf`), it asks
 * about those that do, and lists with them each record that never waited,
 * having a match on the server, and is in no combination: it may be the same
 * person as one that waits. Once none waits, every record is answered.
 */
const recordsByAnswerOf = (review: ReviewOfQuestion, question: Question): RecordsByAnswer => {
  const waiting = SamePersonQuestion.stillUndecidedOf(review.plan, question)
  if (waiting.length === 0) return { asked: [], answered: question.records }
  const [answered, asked] = Arr.partition(question.records, ({ entry }) =>
    isDecidedByQuestion(entry)
      ? waiting.some((waits) => RecordKeyed.sameKey(waits, entry))
      : !isInCombination(review, entry)
  )
  return { asked, answered }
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

/** Whether `title` is written all in capitals. */
const isAllCapitals = (title: string): boolean => title === title.toUpperCase()

/** The fullest of `titles`, one not all in capitals before one that is; `None` of none. */
const fullestOf = (titles: readonly string[]): Option.Option<string> => {
  const inMixedCase = titles.filter((title) => !isAllCapitals(title))
  return Arr.head(
    [...(inMixedCase.length === 0 ? titles : inMixedCase)].toSorted(
      (first, second) => second.length - first.length
    )
  )
}

/**
 * The name the records of `asked` may all be: the fullest ({@link fullestOf})
 * of those presumed one (`tickedAtFirst`); or the
 * one name of them all when none is presumed. `None` when none is and they
 * go by several names.
 */
const whomOf = (
  { readAt }: ReviewOfQuestion,
  asked: readonly RecordAskedAbout[],
  tickedAtFirst: readonly RecordKey.Type[]
): Option.Option<string> => {
  const titleOf = ({ entry }: RecordAskedAbout): string => rowTitleOf(readAt, entry)
  const presumedOne = asked.filter(({ entry }) =>
    tickedAtFirst.some((key) => RecordKeyed.sameKey(entry, key))
  )
  const titles = (presumedOne.length === 0 ? asked : presumedOne).map(titleOf)
  const isOneName = Arr.dedupe(titles.map((title) => title.toLowerCase())).length === 1
  if (presumedOne.length === 0 && !isOneName) return Option.none()
  return fullestOf(titles)
}

/**
 * How a line of the card names another record of `listed`: by its file, since
 * the card lists the records by theirs, or, when another record listed is
 * from that file too, by its name and file.
 */
const namedInCard = (
  review: ReviewOfQuestion,
  listed: readonly RecordAskedAbout[],
  { entry }: RecordAskedAbout
): string => {
  const fileTitle = RecordText.fileTitleOf(review, entry)
  const listedFromFile = listed.filter(
    (record) => RecordText.fileTitleOf(review, record.entry) === fileTitle
  )
  return listedFromFile.length > 1
    ? CombinedRecordText.recordFromFileOf(review.readAt, review, entry)
    : fileTitle
}

/** The record of `records` under `key`. */
const recordUnder = (
  records: readonly RecordAskedAbout[],
  key: RecordKey.Type
): Option.Option<RecordAskedAbout> =>
  Arr.findFirst(records, ({ entry }) => RecordKeyed.sameKey(entry, key))

/** What the resources of two records of the card, as their files state them, say that cannot be true of one person. */
const whatDiffersBetweenRecords = (
  first: RecordAskedAbout,
  second: RecordAskedAbout
): Option.Option<WhatDiffers> =>
  whatDiffersBetween(
    IncomingResource.resourceOf(first.entry),
    IncomingResource.resourceOf(second.entry)
  )

/**
 * What differs between two records core found evidence of difference between.
 *
 * @throws When nothing does, a defect: the evidence is of the same two
 *   resources (`EvidenceOfDifferentEntities.betweenResources`).
 */
const whatDiffersOfTwoAtOdds = (first: RecordAskedAbout, second: RecordAskedAbout): WhatDiffers =>
  Option.getOrThrowWith(
    whatDiffersBetweenRecords(first, second),
    () => new Error('Two records with evidence that they are different compare as different')
  )

/** The match that says why `record` is listed: its best with another of `asked`, else its best of all. */
const bestMatchAmong = (
  asked: readonly RecordAskedAbout[],
  record: RecordAskedAbout
): RecordAskedAbout['matches'][number] =>
  record.matches.find(({ incomingRecord }) => Option.isSome(recordUnder(asked, incomingRecord))) ??
  record.matches[0]

/**
 * Why some of `asked` start ticked, or none, by who they are presumed to be
 * (`SamePersonQuestion.presumptionOf`). When no two are presumed one and one
 * of them goes to an existing record, what ticking another does.
 */
const whyTickedOf = (
  review: ReviewOfQuestion,
  { records, existingRecordsOffered }: Question,
  asked: readonly RecordAskedAbout[]
): string => {
  const resourceType = IncomingResource.resourceTypeOf(records[0].entry)
  return Match.value(SamePersonQuestion.presumptionOf(asked)).pipe(
    Match.tagsExhaustive({
      OnePerson: () => LIKELY_ONES_TICKED_TEXT,
      OnePersonButAtOdds: ({ atOdds: { record, other } }) =>
        noneTickedAsTwoDifferText({
          record: namedInCard(review, asked, record),
          otherRecord: namedInCard(review, asked, other),
          whatDiffers: whatDiffersOfTwoAtOdds(record, other),
        }),
      SeveralPeople: ({ groups }) => noneTickedAsSeveralText(groups.length, resourceType),
      NoTwoTheSame: () =>
        existingRecordsOffered.length === 0
          ? NONE_TICKED_AS_NOT_CLEAR_TEXT
          : tickToUseExistingText(resourceType),
    })
  )
}

/** What the best match of `record` says of why it is listed (`whyListedText`). The other record of the match is named, but when the card asks about the two alone. */
const whyListedOf = (
  review: ReviewOfQuestion,
  question: Question,
  asked: readonly RecordAskedAbout[],
  record: RecordAskedAbout
): string => {
  const bestMatch = bestMatchAmong(asked, record)
  const otherRecord = recordUnder(question.records, bestMatch.incomingRecord)
  const nameAgreement = MatchBasis.$match(bestMatch.basis, {
    ByIdentifier: (basis) => basis.nameAgreement,
    ByNameOnly: (basis) => Option.some(basis.nameAgreement),
  })
  return whyListedText({
    resourceType: IncomingResource.resourceTypeOf(record.entry),
    sharedNumber: MatchBasis.$is('ByIdentifier')(bestMatch.basis)
      ? Option.flatMap(otherRecord, (other) =>
          sharedNumberNameOf(
            IncomingResource.resourceOf(record.entry),
            IncomingResource.resourceOf(other.entry)
          )
        )
      : Option.none(),
    nameAgreement,
    whatDiffers: Option.flatMap(MatchBasis.evidenceOfDifferentEntitiesOf(bestMatch.basis), () =>
      Option.flatMap(otherRecord, (other) => whatDiffersBetweenRecords(record, other))
    ),
    otherRecord: otherRecord.pipe(
      Option.filter((other) => asked.length !== 2 || !asked.includes(other)),
      Option.map((other) => namedInCard(review, question.records, other))
    ),
  })
}

/**
 * What a record of `asked` not ticked at first says of those it cannot be
 * one person with (`differsFromText`), a line for each thing that differs:
 * of the ones ticked at first, or, when none is, of every other. None for a
 * record ticked at first, nor of the record its best match already says so
 * of.
 */
const differencesOf = (
  review: ReviewOfQuestion,
  asked: readonly RecordAskedAbout[],
  tickedAtFirst: readonly RecordKey.Type[],
  record: RecordAskedAbout
): readonly string[] => {
  const isTickedAtFirst = ({ entry }: RecordAskedAbout): boolean =>
    tickedAtFirst.some((key) => RecordKeyed.sameKey(entry, key))
  if (isTickedAtFirst(record)) return []
  const { incomingRecord: bestMatchKey } = bestMatchAmong(asked, record)
  const comparedWith = asked.filter(
    (other) =>
      other !== record &&
      !RecordKeyed.sameKey(other.entry, bestMatchKey) &&
      (tickedAtFirst.length === 0 || isTickedAtFirst(other))
  )
  const differing = Arr.filterMap(comparedWith, (other) =>
    Option.map(whatDiffersBetweenRecords(record, other), (whatDiffers) => ({
      whatDiffers,
      named: namedInCard(review, asked, other),
    }))
  )
  return groupInOrder(differing, ({ whatDiffers }) => whatDiffers).map(({ key, items }) =>
    differsFromText(
      key,
      Arr.map(items, ({ named }) => named)
    )
  )
}

/** Whether the records of `first` and `second` go into one record, new or existing: the reviewer said they are one. */
const goIntoOneRecord = (
  { plan }: ReviewOfQuestion,
  first: PlanEntry.Type,
  second: PlanEntry.Type
): boolean =>
  Option.exists(ImportPlan.idIfAdded(plan, first), (idOfFirst) =>
    Option.contains(ImportPlan.idIfAdded(plan, second), idOfFirst)
  )

/** Two records of a question that share a number and are evidently two people's. */
type SharedNumberOfTwo = readonly [RecordAskedAbout, RecordAskedAbout]

/**
 * Each two records of `question` whose match is by identifier with evidence
 * that they are different people, once, in the order they are listed: one of
 * them may carry the wrong number. Not two the reviewer has since put
 * together, whose answer it is that they are one.
 */
const sharedNumbersOfTwoPeople = (
  review: ReviewOfQuestion,
  { records }: Question
): readonly SharedNumberOfTwo[] =>
  records.flatMap((record, index) =>
    Arr.filterMap(
      record.matches.filter(({ basis }) =>
        Option.isSome(MatchBasis.evidenceOfDifferentEntitiesOf(basis))
      ),
      ({ incomingRecord }) =>
        recordUnder(records.slice(index + 1), incomingRecord).pipe(
          Option.filter((other) => !goIntoOneRecord(review, record.entry, other.entry)),
          Option.map((other) => [record, other] as const)
        )
    )
  )

/**
 * {@link SharedNumberOfTwo} as the warning says it (`sharedNumberWarning`).
 *
 * @throws When the two share no number, a defect: their match is by one.
 */
const sharedNumberOfTwoTextOf = (
  review: ReviewOfQuestion,
  [record, other]: SharedNumberOfTwo
): SharedNumberOfTwoText => {
  const nameOf = ({ entry }: RecordAskedAbout): string =>
    CombinedRecordText.recordFromFileOf(review.readAt, review, entry)
  return {
    record: nameOf(record),
    otherRecord: nameOf(other),
    sharedNumber: sharedNumberNameOf(
      IncomingResource.resourceOf(record.entry),
      IncomingResource.resourceOf(other.entry)
    ).pipe(Option.getOrThrowWith(() => new Error('A match by identifier shares one'))),
    whatDiffers: whatDiffersOfTwoAtOdds(record, other),
  }
}

/**
 * Where the records of `answered` go, as the answer says it (`answerText`):
 * each combination they are in, counted whole, then those decided alone, by
 * where they go.
 */
const decidedTogetherOf = (
  review: ReviewOfQuestion,
  answered: readonly RecordAskedAbout[]
): readonly DecidedTogetherText[] => {
  const whereItGoesOf = (entry: PlanEntry.Type): DecidedTogetherText['whereItGoes'] =>
    CombinedRecordText.whereKeptRecordGoesBy(
      review.readAt,
      ImportPlan.terminalChoiceOf(review.plan, entry)
    )
  const [alone, inCombination] = Arr.partition(answered, ({ entry }) =>
    isInCombination(review, entry)
  )
  const keptEntries = Arr.dedupeWith(
    Arr.filterMap(inCombination, ({ entry }) => ImportPlan.terminalEntryOf(review.plan, entry)),
    (first: PlanEntry.Type, second: PlanEntry.Type) => RecordKeyed.sameKey(first, second)
  )
  return [
    ...keptEntries.map((kept) => ({
      count:
        1 +
        CombinedRecords.otherConstituentsOf(review.combinedRecords, RecordKeyed.keyOf(kept)).length,
      isCombined: true,
      whereItGoes: whereItGoesOf(kept),
    })),
    ...groupInOrder(alone, ({ entry }) => {
      const whereItGoes = whereItGoesOf(entry)
      // Two existing records can go by one name, and are two places.
      const existingId =
        whereItGoes._tag === 'IntoServerRecord'
          ? ImportPlan.idIfAdded(review.plan, entry)
          : Option.none<string>()
      return Data.struct({ whereItGoes, existingId })
    }).map(({ key: { whereItGoes }, items }) => ({
      count: items.length,
      isCombined: false,
      whereItGoes,
    })),
  ]
}

/**
 * Who the records of `answered` are of, by the answer: those that go into one
 * record, combined or into one existing record, are one person's.
 */
const whoTheyAreOf = (
  review: ReviewOfQuestion,
  answered: readonly RecordAskedAbout[]
): WhoTheyAre => {
  const { readAt, plan } = review
  const terminalOf = (entry: PlanEntry.Type): PlanEntry.Type =>
    Option.getOrElse(ImportPlan.terminalEntryOf(plan, entry), () => entry)
  const putTogether = groupInOrder(answered, ({ entry }) =>
    ImportPlan.idIfAdded(plan, entry).pipe(
      Option.map((id): string | RecordKey.Type => id),
      Option.getOrElse(() => RecordKeyed.keyOf(terminalOf(entry)))
    )
  ).filter(({ items }) => items.length > 1 || isInCombination(review, items[0].entry))
  const [onlyPerson, ...morePeople] = putTogether
  if (onlyPerson === undefined) {
    return answered.some(({ entry }) =>
      Option.exists(ImportPlan.terminalChoiceOf(plan, entry), RecordChoice.is('DontAdd'))
    )
      ? WhoTheyAre.NotSaid()
      : WhoTheyAre.Separate()
  }
  if (morePeople.length > 0) return WhoTheyAre.SeveralPeople()
  const titles = onlyPerson.items.flatMap(({ entry }) => [
    rowTitleOf(readAt, terminalOf(entry)),
    rowTitleOf(readAt, entry),
  ])
  return WhoTheyAre.OnePerson({
    name: Option.getOrElse(fullestOf(titles), () => rowTitleOf(readAt, onlyPerson.items[0].entry)),
    apart: answered.length - onlyPerson.items.length,
  })
}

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

/**
 * Why an answer is refused (`applySamePersonAnswer`'s `refusal`), as the
 * card says it, naming the ticked record it is refused for as its line does.
 *
 * @throws When the plan holds no record under the refusal's key, a defect:
 *   the card answers with its records' keys alone.
 */
const answerRefusedOf = (review: ReviewOfQuestion, refusal: CombineRefusal): AnswerRefused => {
  const record = ImportPlan.get(review.plan, refusal.record).pipe(
    Option.map((entry) => CombinedRecordText.recordFromFileOf(review.readAt, review, entry)),
    Option.getOrThrowWith(() => new Error('An answer is refused for a record of the plan'))
  )
  return CombineRefusal.$is('GoesToExistingRecord')(refusal)
    ? AnswerRefused.GoesToAnotherExistingRecord({ record })
    : AnswerRefused.CannotBeCombined({ record })
}

/** Whether the record of `entry` can be ticked: not when it goes to an existing record (`PlanEntry.hasIdentityMatchThatMayBeItsOwn`). */
const canBeTicked = ({ entry }: RecordAskedAbout): boolean =>
  !PlanEntry.hasIdentityMatchThatMayBeItsOwn(entry)

export {
  answerRefusedOf,
  canBeTicked,
  decidedTogetherOf,
  differencesOf,
  hasCardOfItsOwn,
  isDecidedByQuestion,
  keysDecidedByAnswer,
  recordsByAnswerOf,
  sharedNumberOfTwoTextOf,
  sharedNumbersOfTwoPeople,
  whomOf,
  whoTheyAreOf,
  whyListedOf,
  whyTickedOf,
}
export type { Question, RecordAskedAbout, RecordsByAnswer, ReviewOfQuestion, SharedNumberOfTwo }
