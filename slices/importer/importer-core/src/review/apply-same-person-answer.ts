/**
 * A same-person answer applied: the plan once it is said which of the
 * question's records are one person, and where that person goes.
 *
 * @packageDocumentation
 */
import {
  type FhirResource,
  type FhirResourceWithId,
  sameStoredResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, Either, Option, pipe } from 'effect'

import {
  ImportPlan,
  IncomingRecord,
  IncomingResource,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
  SamePersonQuestion,
} from '../domain/index.ts'
import { chooseExisting, otherRecordCollidingWith } from './choose-existing.ts'
import {
  combineIncomingRecords,
  CombineRefusal,
  combineRefusalOf,
  type RecordsToCombine,
} from './combine-incoming-records.ts'
import * as CombinedRecords from './combined-records.ts'

/**
 * The records of a question said to be one person, and where that person
 * goes.
 *
 * - `CombinedAsNew`: the records are combined and the terminal one is saved
 *   as new, its edit `editOfTerminal`, made of what they all say
 *   (`synthesizedCombinationOf`, `editOfTerminalFrom`). That says the person
 *   is none of the server records the question offers as the choices
 *   stand (`SamePersonQuestion.existingRecordsStillOfferedOf`), so the
 *   terminal one is saved as new though one of them has an uncertain server
 *   match. A record combined into one of them by hand, from outside the
 *   question or decided on its own card, may be a server record the
 *   question did not offer: while the server may hold it as one, the
 *   terminal one is left undecided, and which server record they all are is
 *   asked at it.
 * - `IntoExistingRecord`: each of `records`, one or more, goes into
 *   `existing`, a server record, as a pick of it does for one
 *   (`chooseExisting`). None is combined into another.
 */
type OnePerson = Data.TaggedEnum<{
  CombinedAsNew: RecordsToCombine & { readonly editOfTerminal: Option.Option<FhirResource> }
  IntoExistingRecord: {
    readonly records: Arr.NonEmptyReadonlyArray<RecordKey.Type>
    readonly existing: FhirResourceWithId
  }
}>

const OnePerson = Data.taggedEnum<OnePerson>()

/** The keys of the records `onePerson` says are one person. */
const keysSaidToBeOnePersonOf: (onePerson: OnePerson) => readonly RecordKey.Type[] =
  OnePerson.$match({
    CombinedAsNew: ({ terminal, otherConstituents }) => [terminal, ...otherConstituents],
    IntoExistingRecord: ({ records }) => records,
  })

/**
 * An answer to a `SamePersonQuestion`: the choices it makes.
 *
 * - `onePerson`: the records said to be one person and where that person
 *   goes ({@link OnePerson}); `None` when all are kept separate.
 * - `savedAsNew`: the question's other records the answer covers: those
 *   `SamePersonQuestion.savedAsNewBesideTicked` gives beside one person, or
 *   every one still undecided when all are kept separate.
 */
interface SamePersonAnswer {
  readonly onePerson: Option.Option<OnePerson>
  readonly savedAsNew: readonly RecordKey.Type[]
}

/**
 * `plan` as `question` is answered on, when its records under `onePerson`
 * are said to be one person (none when all are kept separate): what was said
 * of who they are and where they go taken back.
 *
 * - Each record of the question that waits for its answer
 *   (`SamePersonQuestion.stillUndecidedOf`) and each of `onePerson` is taken
 *   out of the record it is combined into (`ImportPlan.reset`), whose edit is
 *   cleared: what the edit took from it is another person's from then on.
 * - Every choice made for one of `onePerson` is cleared, a server record
 *   among them: the answer says where that person goes, for all of them
 *   alike.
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
    ...onePerson,
  ]
  return Arr.reduce(recordsTakenFrom, ImportPlan.reset(plan, keysToTakeBack), (takenBack, key) =>
    ImportPlan.setEdit(takenBack, key, Option.none())
  )
}

/** The questions of `plan` that ask about one of the records under `keys`. */
const questionsAskingAboutAnyOf = (
  plan: ImportPlan.Type,
  keys: readonly RecordKey.Type[]
): readonly SamePersonQuestion.Type[] =>
  SamePersonQuestion.questionsOf(plan).filter(({ records }) =>
    records.some(({ entry }) => keys.some((key) => RecordKeyed.sameKey(entry, key)))
  )

/** `plan` as `answer` is applied on: {@link planToAnswerOn} for each question a record it names is in. */
const planToApplyOn = (plan: ImportPlan.Type, answer: SamePersonAnswer): ImportPlan.Type => {
  const onePerson = Option.match(answer.onePerson, {
    onNone: () => [],
    onSome: keysSaidToBeOnePersonOf,
  })
  return Arr.reduce(
    questionsAskingAboutAnyOf(plan, [...onePerson, ...answer.savedAsNew]),
    plan,
    (answeredOn, question) => planToAnswerOn(answeredOn, question, onePerson)
  )
}

/**
 * Why the record under `key` does not go into `existing` in `answeredOn`;
 * `None` when it does. Refused: a record the plan holds no entry for or of
 * another type than `existing`, one that goes to its own server record by
 * an identity match, and a server record another record would be saved as
 * new under (`otherRecordCollidingWith`).
 */
const intoExistingRefusalOf = (
  answeredOn: ImportPlan.Type,
  existing: FhirResourceWithId,
  key: RecordKey.Type
): Option.Option<CombineRefusal> =>
  Option.match(ImportPlan.get(answeredOn, key), {
    onNone: () => Option.some(CombineRefusal.UndefinedForConstituents({ record: key })),
    onSome: (entry) => {
      if (IncomingResource.resourceTypeOf(entry) !== existing.resourceType) {
        return Option.some(CombineRefusal.UndefinedForConstituents({ record: key }))
      }
      if (PlanEntry.hasIdentityMatchThatMayBeItsOwn(entry)) {
        return Option.some(CombineRefusal.GoesToExistingRecord({ record: key }))
      }
      return Option.map(otherRecordCollidingWith(answeredOn, key, existing), (colliding) =>
        CombineRefusal.ExistingRecordTakenByAnother({ record: RecordKeyed.keyOf(colliding) })
      )
    },
  })

/** Why `answer` is not applied, read on `answeredOn`, the plan it is applied on ({@link answerRefusalOf}). */
const refusalOn = (
  answeredOn: ImportPlan.Type,
  { onePerson, savedAsNew }: SamePersonAnswer
): Option.Option<CombineRefusal> =>
  Option.flatMap(onePerson, (saidToBeOne) =>
    pipe(
      Arr.findFirst(savedAsNew, (key) =>
        keysSaidToBeOnePersonOf(saidToBeOne).some((ofOnePerson) =>
          RecordKeyed.sameKey(ofOnePerson, key)
        )
      ),
      Option.map((record) => CombineRefusal.UndefinedForConstituents({ record })),
      Option.orElse(() =>
        OnePerson.$match(saidToBeOne, {
          CombinedAsNew: (recordsToCombine) => combineRefusalOf(answeredOn, recordsToCombine),
          IntoExistingRecord: ({ records, existing }) =>
            Arr.findFirst(records, (key) => intoExistingRefusalOf(answeredOn, existing, key)),
        })
      )
    )
  )

/**
 * Why `answer` is not applied to `plan` ({@link applySamePersonAnswer}),
 * naming the first record refused; `None` when it is. It reads the plan the
 * answer is applied on, with what was said of its records taken back, and
 * makes none of the answer's choices.
 *
 * - A record said to be one person and saved as new too:
 *   `UndefinedForConstituents`.
 * - `CombinedAsNew`: why the records are not combined (`combineRefusalOf`).
 * - `IntoExistingRecord`: why one of them does not go into the server
 *   record: `GoesToExistingRecord` for one that goes to its own by
 *   identifier, `ExistingRecordTakenByAnother` for a server record another
 *   record would be saved as new under, `UndefinedForConstituents` for one
 *   the plan does not hold or of another type.
 */
const answerRefusalOf = (
  plan: ImportPlan.Type,
  answer: SamePersonAnswer
): Option.Option<CombineRefusal> => refusalOn(planToApplyOn(plan, answer), answer)

/**
 * `answeredOn` with the records under `records` merged into `existing`, one
 * at a time in merge order, so each takes what the earlier ones brought
 * into it (`chooseExisting`).
 */
const withEachGoneInto = (
  answeredOn: ImportPlan.Type,
  { records, existing }: Data.TaggedEnum.Value<OnePerson, 'IntoExistingRecord'>
): Either.Either<ImportPlan.Type, CombineRefusal> =>
  Arr.reduce<PlanEntry.Type, Either.Either<ImportPlan.Type, CombineRefusal>>(
    IncomingRecord.inMergeOrder(Arr.filterMap(records, (key) => ImportPlan.get(answeredOn, key))),
    Either.right(answeredOn),
    (soFar, entry) =>
      Either.flatMap(soFar, (plan) =>
        Either.fromOption(chooseExisting(plan, RecordKeyed.keyOf(entry), existing), () =>
          CombineRefusal.UndefinedForConstituents({ record: RecordKeyed.keyOf(entry) })
        )
      )
  )

/**
 * Whether the server may hold a constituent of the record under `terminal`
 * in `combined`, with nothing decided for it
 * (`SamePersonQuestion.isAskedAboutOnServer`), as one of its uncertain
 * matches that is none of `offered`, the server records the question
 * offered: one combined by hand into a record said to be one person, from
 * outside the question or decided on its own card. Saving them as new would
 * rule that server record out though no one was asked about it.
 */
const isServerMatchNotOfferedOpen = (
  combined: ImportPlan.Type,
  terminal: RecordKey.Type,
  offered: readonly FhirResourceWithId[]
): boolean =>
  CombinedRecords.otherConstituentsOf(
    CombinedRecords.groupedByTerminalEntry(combined),
    terminal
  ).some(
    (entry) =>
      SamePersonQuestion.isAskedAboutOnServer(combined, entry) &&
      SamePersonQuestion.hasUncertainServerMatch(entry) &&
      PlanEntry.matchesOf(entry).some(
        ({ resource }) => !offered.some((existing) => sameStoredResource(existing, resource))
      )
  )

/**
 * `answeredOn` with the records under `combination` combined
 * (`combineIncomingRecords`) and the terminal one saved as new, its edit
 * `editOfTerminal`. The terminal one is left undecided, to be asked which
 * server record they all are, when the server may hold a constituent as a
 * server record that is none of `offered`, those the question offered
 * ({@link isServerMatchNotOfferedOpen}).
 */
const withCombinedAsNew = (
  answeredOn: ImportPlan.Type,
  {
    terminal,
    otherConstituents,
    editOfTerminal,
  }: Data.TaggedEnum.Value<OnePerson, 'CombinedAsNew'>,
  offered: readonly FhirResourceWithId[]
): Either.Either<ImportPlan.Type, CombineRefusal> =>
  Either.map(
    combineIncomingRecords(answeredOn, {
      terminal,
      otherConstituents,
      editOfTerminal: Option.none(),
    }),
    (combined) =>
      ImportPlan.setEdit(
        isServerMatchNotOfferedOpen(combined, terminal, offered)
          ? combined
          : ImportPlan.choose(combined, [terminal], RecordChoice.SaveAsNewRecord()),
        terminal,
        editOfTerminal
      )
  )

/**
 * The server records the questions asking about the records `onePerson`
 * names offer in `plan`, as the choices stand
 * (`SamePersonQuestion.existingRecordsStillOfferedOf`), before the answer.
 */
const existingRecordsOfferedFor = (
  plan: ImportPlan.Type,
  onePerson: OnePerson
): readonly FhirResourceWithId[] =>
  questionsAskingAboutAnyOf(plan, keysSaidToBeOnePersonOf(onePerson)).flatMap((question) =>
    SamePersonQuestion.existingRecordsStillOfferedOf(plan, question)
  )

/**
 * `plan` with a question answered: what was said of who its records are and
 * where they go taken back ({@link planToAnswerOn}), the one person put where
 * the answer says ({@link OnePerson}), then Save as new chosen for the
 * records under `savedAsNew` (`ImportPlan.choose`). It is all or nothing, so
 * no question is left half answered.
 *
 * @returns Why the answer is not applied, when it is not
 *   ({@link answerRefusalOf}): then nothing is saved as new either.
 */
const applySamePersonAnswer = (
  plan: ImportPlan.Type,
  answer: SamePersonAnswer
): Either.Either<ImportPlan.Type, CombineRefusal> =>
  Either.gen(function* () {
    const answeredOn = planToApplyOn(plan, answer)
    const refusal = refusalOn(answeredOn, answer)
    if (Option.isSome(refusal)) return yield* Either.left(refusal.value)
    const withOnePerson = yield* Option.match(answer.onePerson, {
      onNone: () => Either.right(answeredOn),
      onSome: OnePerson.$match({
        CombinedAsNew: (combination) =>
          withCombinedAsNew(answeredOn, combination, existingRecordsOfferedFor(plan, combination)),
        IntoExistingRecord: (intoExisting) => withEachGoneInto(answeredOn, intoExisting),
      }),
    })
    return ImportPlan.choose(withOnePerson, answer.savedAsNew, RecordChoice.SaveAsNewRecord())
  })

export {
  answerRefusalOf,
  applySamePersonAnswer,
  keysSaidToBeOnePersonOf,
  OnePerson,
  planToAnswerOn,
}
export type { SamePersonAnswer }
