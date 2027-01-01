import type { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
/**
 * An import plan: one entry per record of an import, over every file that
 * brought it, each holding a choice suggested from what the server holds and
 * changed by the reviewer.
 *
 * @packageDocumentation
 */
import {
  type FhirResource,
  type FhirResourceWithId,
  sameStoredResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Equal, HashMap, HashSet, Option, pipe } from 'effect'

import type * as LogicalReferenceMap from '../candidates/logical-reference-map.ts'
import type * as DifferencesMemo from '../differences/differences-memo.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'
import type * as RecordReferences from '../records/record-references.ts'
import * as ContributionsMemo from './contributions-memo.ts'
import * as PlanEntry from './plan-entry.ts'
import * as RecordChoice from './record-choice.ts'
import * as RecordReviewed from './record-reviewed.ts'
import * as SamePersonQuestion from './same-person-question.ts'

/**
 * One entry per record of an import, in plan order, each holding its
 * record's suggestion and, in it, the server records matched to the
 * record. Beside them: the references between the records
 * (`groupFileSetRecords`), the differences memo their references are
 * compared by (`DifferencesMemo`), the contributions memo their merges are
 * applied through (`ContributionsMemo`), and each external reference beside
 * the server records matched to its target.
 *
 * @remarks
 * Plan order is the order the records' first file-set records came in. The record
 * references depend on the records alone. The differences memo depends on
 * the records and their matches. Neither depends on a choice.
 *
 * Every difference in the plan is measured by `differencesMemo`, which
 * {@link make}'s caller makes from the right records. Every copy of a plan
 * (`choose`, `reset`, `setEdit`, `withEntries`) shares both memos, and a
 * read again makes new ones. They are the two mutable values a plan holds
 * (`DifferencesMemo.Type`, `ContributionsMemo.Type`).
 */
interface Type {
  readonly entries: readonly PlanEntry.Type[]
  readonly recordReferences: RecordReferences.Type
  readonly differencesMemo: DifferencesMemo.Type
  readonly contributionsMemo: ContributionsMemo.Type
  readonly externalReferenceTargetMatches: LogicalReferenceMap.Type<readonly ResourceMatch.Type[]>
  /**
   * Which of its records may be one person, each question beside the
   * answer. The choices of the records an answer combines are written from
   * it (`answerSamePersonQuestion`), and by nothing else; anyone else asked
   * about takes choices as any record does.
   */
  readonly samePersonQuestions: readonly SamePersonQuestion.QuestionInPlan[]
  /** Where in `samePersonQuestions` the question that asks about each record is, under the record's key. */
  readonly samePersonQuestionIndexByKey: HashMap.HashMap<RecordKey.Type, number>
}

/**
 * The plan of `entries`, in plan order, beside the references between their
 * records (`recordReferences`), the differences memo their differences are
 * measured by (`differencesMemo`), the contributions memo their merges are
 * applied through (`contributionsMemo`) and the import's
 * `externalReferenceTargetMatches`, one entry per `recordReferences`' external
 * reference.
 *
 * @remarks
 * The caller keeps one rule: `differencesMemo` is the memo made from the
 * records with matches these entries were suggested from (`DifferencesMemo.make`).
 * A memo made from other records gives wrong differences. Outside tests,
 * `suggestPlan` is where a plan is made.
 */
const make = ({
  entries,
  recordReferences,
  differencesMemo,
  contributionsMemo,
  externalReferenceTargetMatches,
  samePersonQuestions,
}: Omit<Type, 'samePersonQuestionIndexByKey'>): Type => ({
  entries,
  recordReferences,
  differencesMemo,
  contributionsMemo,
  externalReferenceTargetMatches,
  samePersonQuestions,
  samePersonQuestionIndexByKey: HashMap.fromIterable(
    samePersonQuestions.flatMap(({ question }, index) =>
      question.recordKeys.map((key) => [key, index] as const)
    )
  ),
})

/**
 * `plan` with `entries` in place of its own, each the entry of `plan` for
 * the same record, in plan order, maybe with another choice. Its references,
 * memos and external reference target matches stay as they are.
 */
const withEntries = (plan: Type, entries: readonly PlanEntry.Type[]): Type => ({
  ...plan,
  entries,
})

/** The entry of `plan` for the record under `key`. */
const get = (plan: Type, key: RecordKey.Type): Option.Option<PlanEntry.Type> =>
  Arr.findFirst(plan.entries, (entry) => RecordKeyed.sameKey(entry, key))

/** Whether `plan` holds an entry for the record under `key`. */
const has = (plan: Type, key: RecordKey.Type): boolean =>
  Arr.some(plan.entries, (entry) => RecordKeyed.sameKey(entry, key))

/** `plan` with each entry of a record under one of `keys` replaced by what `modify` makes of it. */
const modifyEntries = ({
  plan,
  keys,
  modify,
}: {
  readonly plan: Type
  readonly keys: Iterable<RecordKey.Type>
  readonly modify: (entry: PlanEntry.Type) => PlanEntry.Type
}): Type => {
  const modified = HashSet.fromIterable(keys)
  return {
    ...plan,
    entries: plan.entries.map((entry) =>
      HashSet.has(modified, RecordKeyed.keyOf(entry)) ? modify(entry) : entry
    ),
  }
}

/**
 * The terminal entry of `entry`'s record: its own, unless its effective
 * choice combines it into another incoming record
 * (`RecordChoice.CombineIntoIncomingRecord`), when it is the terminal entry of
 * that record. So a chain of combinations is followed to its end, and the entry
 * given back holds a terminal choice or none.
 *
 * @returns `None` when the chain names a record `plan` holds no entry for,
 *   or comes back on itself. Nothing is decided for such a record.
 *
 * @remarks
 * The one place that says every constituent of a record goes where its
 * terminal constituent goes: their content, id and choice are those of the
 * terminal one. It is read from the choices each time and stored nowhere, so
 * no choice leaves a stale answer.
 */
const terminalEntryOf = (plan: Type, entry: PlanEntry.Type): Option.Option<PlanEntry.Type> => {
  /** The entry at the end of the chain from `current`, having passed the entries of `passedKeys`. */
  const endOfChainFrom = (
    current: PlanEntry.Type,
    passedKeys: HashSet.HashSet<RecordKey.Type>
  ): Option.Option<PlanEntry.Type> =>
    Option.match(RecordReviewed.nextConstituentOf(current), {
      onNone: () => Option.some(current),
      onSome: (nextConstituent) =>
        HashSet.has(passedKeys, nextConstituent)
          ? Option.none()
          : Option.flatMap(get(plan, nextConstituent), (next) =>
              endOfChainFrom(next, HashSet.add(passedKeys, nextConstituent))
            ),
    })
  return RecordReviewed.isCombinedIntoIncoming(entry)
    ? endOfChainFrom(entry, HashSet.make(RecordKeyed.keyOf(entry)))
    : Option.some(entry)
}

/**
 * The choice that decides what becomes of `entry`'s record: the effective
 * choice of its terminal entry ({@link terminalEntryOf}), a terminal choice
 * (`RecordChoice.Terminal`). `None` while that entry has no choice, and when
 * there is none.
 */
const terminalChoiceOf = (
  plan: Type,
  entry: PlanEntry.Type
): Option.Option<RecordChoice.Terminal> =>
  pipe(
    terminalEntryOf(plan, entry),
    Option.flatMap(RecordReviewed.effectiveChoiceOf),
    Option.filter(RecordChoice.isTerminal)
  )

/**
 * Whether nothing is decided for `entry`'s record, which blocks the write:
 * its terminal entry ({@link terminalEntryOf}) has no effective choice
 * (`RecordReviewed.isUndecided`), or there is none.
 */
const isUndecided = (plan: Type, entry: PlanEntry.Type): boolean =>
  terminalEntryOf(plan, entry).pipe(
    Option.map(RecordReviewed.isUndecided),
    Option.getOrElse(() => true)
  )

/**
 * The id `entry`'s record is added under: the one its terminal entry
 * ({@link terminalEntryOf}) adds its record under (`PlanEntry.idIfAdded`).
 * `None` when it is not added, and when nothing is decided.
 *
 * @remarks
 * Read off the plan's choices alone, so every record's id is known before
 * any record lands, and a landed record's choice writes or links under the
 * same id. A record left out as unneeded keeps this id, though it is
 * neither written nor linked.
 */
const idIfAdded = (plan: Type, entry: PlanEntry.Type): Option.Option<string> =>
  Option.flatMap(terminalEntryOf(plan, entry), PlanEntry.idIfAdded)

/** The same-person question of `plan` that asks about the record under `key`, beside its answer; `None` for a record in none. */
const samePersonQuestionAbout = (
  plan: Type,
  key: RecordKey.Type
): Option.Option<SamePersonQuestion.QuestionInPlan> =>
  Option.flatMap(HashMap.get(plan.samePersonQuestionIndexByKey, key), (index) =>
    Arr.get(plan.samePersonQuestions, index)
  )

/** `plan` with the question that asks about the record under `key` made what `modify` makes of it. */
const modifySamePersonQuestion = (
  plan: Type,
  key: RecordKey.Type,
  modify: (questionInPlan: SamePersonQuestion.QuestionInPlan) => SamePersonQuestion.QuestionInPlan
): Type => ({
  ...plan,
  samePersonQuestions: plan.samePersonQuestions.map((questionInPlan) =>
    SamePersonQuestion.asksAbout(questionInPlan.question, key)
      ? modify(questionInPlan)
      : questionInPlan
  ),
})

/** `plan` with `answer` stored on the question that asks about the record under `key`, confirmed when it was. It writes no choice: `answerSamePersonQuestion` does both. */
const withSamePersonAnswer = (
  plan: Type,
  key: RecordKey.Type,
  answer: SamePersonQuestion.Answer
): Type => modifySamePersonQuestion(plan, key, (questionInPlan) => ({ ...questionInPlan, answer }))

/** `plan` with the answer of the question that asks about the record under `key` confirmed. */
const withSamePersonAnswerConfirmed = (plan: Type, key: RecordKey.Type): Type =>
  modifySamePersonQuestion(plan, key, (questionInPlan) => ({
    ...questionInPlan,
    isConfirmed: true,
  }))

/** Whether the record under `key` waits on the reviewer to confirm who is one person. */
const isAwaitingSamePersonAnswer = (plan: Type, key: RecordKey.Type): boolean =>
  Option.exists(samePersonQuestionAbout(plan, key), ({ isConfirmed }) => !isConfirmed)

/** The key a decision on the record under `key` is counted by: the first record of its same-person question, for one asked about, else its own. */
const keyDecidedBy = (plan: Type, key: RecordKey.Type): RecordKey.Type =>
  samePersonQuestionAbout(plan, key).pipe(
    Option.flatMap(({ question }) => Arr.head(question.recordKeys)),
    Option.getOrElse(() => key)
  )

/**
 * The keys of the records a decision is waited on, each once, in plan
 * order: for each undecided record ({@link isUndecided}), and each asked
 * about by a question not confirmed yet, its terminal
 * record, where the decision is made, or the record itself when it has none.
 *
 * @remarks
 * So the constituents of one record are one decision, however many of them
 * are undecided, and so are the records one same-person question asks about
 * ({@link keyDecidedBy}).
 */
const keysToDecide = (plan: Type): readonly RecordKey.Type[] =>
  pipe(
    plan.entries.filter(
      (entry) =>
        isUndecided(plan, entry) || isAwaitingSamePersonAnswer(plan, RecordKeyed.keyOf(entry))
    ),
    Arr.map((entry) =>
      keyDecidedBy(
        plan,
        RecordKeyed.keyOf(Option.getOrElse(terminalEntryOf(plan, entry), () => entry))
      )
    ),
    Arr.dedupe
  )

/** The existing record `entry`'s effective choice merges it into; `None` for any other choice and for no choice. */
const existingResourceIfMergeChosen = (entry: PlanEntry.Type): Option.Option<FhirResourceWithId> =>
  Option.flatMap(RecordReviewed.effectiveChoiceOf(entry), RecordChoice.existingRecordOf)

/**
 * Whether `entry`'s effective choice merges it into one of
 * `existingRecords`, each compared as one server record (`sameStoredResource`).
 */
const mergesIntoOneOf = ({
  entry,
  existingRecords,
}: {
  readonly entry: PlanEntry.Type
  readonly existingRecords: readonly FhirResourceWithId[]
}): boolean =>
  Option.exists(existingResourceIfMergeChosen(entry), (existing) =>
    existingRecords.some((existingRecord) => sameStoredResource(existingRecord, existing))
  )

/** Whether `left` and `right`, two entries of one record, contribute the same to the existing record they merge into (`ContributionsMemo.contributionIfMergeOf`, through `contributionsMemo`). */
const haveSameContribution = (
  contributionsMemo: ContributionsMemo.Type,
  left: PlanEntry.Type,
  right: PlanEntry.Type
): boolean =>
  left === right ||
  Equal.equals(
    ContributionsMemo.contributionIfMergeOf(contributionsMemo, left),
    ContributionsMemo.contributionIfMergeOf(contributionsMemo, right)
  )

/** The entries of `among` after `than` in merge order (`IncomingRecord.inMergeOrder`). */
const laterInMergeOrder = ({
  than,
  among,
}: {
  readonly than: PlanEntry.Type
  readonly among: readonly PlanEntry.Type[]
}): readonly PlanEntry.Type[] =>
  pipe(
    IncomingRecord.inMergeOrder(among),
    Arr.dropWhile((entry) => !RecordKeyed.sameKey(entry, than)),
    Arr.drop(1)
  )

/**
 * The keys of the records edited in `after` whose edit no longer starts
 * where it was made: each record later in merge order than a record whose
 * contribution changed from `before` to `after`, into an existing record
 * that record merged into before or merges into after.
 *
 * @remarks
 * An edit of a merge starts from the existing record with the records
 * ahead of it applied (`resourceEditStartsFrom`), so a change to what one
 * of those contributes moves where the edit starts.
 *
 * A record combined into an incoming record contributes nothing here, though
 * it goes into the existing record its terminal record merges into: it
 * brings its identifiers alone, which an edit cannot change and
 * which are added whatever the edit says. So it moves the start of no edit.
 */
const keysWithEditStartMoved = ({
  before,
  after,
}: {
  readonly before: Type
  readonly after: Type
}): readonly RecordKey.Type[] =>
  Arr.flatMap(
    Arr.zip(before.entries, after.entries),
    ([entryBefore, entryAfter]: readonly [PlanEntry.Type, PlanEntry.Type]) => {
      if (haveSameContribution(before.contributionsMemo, entryBefore, entryAfter)) return []
      const existingBeforeAndAfter = [entryBefore, entryAfter].flatMap((entry) =>
        Option.toArray(existingResourceIfMergeChosen(entry))
      )
      return pipe(
        laterInMergeOrder({ than: entryAfter, among: after.entries }),
        Arr.filter(
          (later) =>
            RecordReviewed.isEdited(later) &&
            mergesIntoOneOf({ entry: later, existingRecords: existingBeforeAndAfter })
        ),
        Arr.map(RecordKeyed.keyOf)
      )
    }
  )

/**
 * `plan` with the reviewer's `choice` for every record under one of `keys`,
 * each edit removed whose start that moves: the record's own
 * (`PlanEntry.withChoice`), and each later record's into the same existing
 * record ({@link keysWithEditStartMoved}).
 */
const choose = (plan: Type, keys: Iterable<RecordKey.Type>, choice: RecordChoice.Type): Type => {
  const chosen = modifyEntries({
    plan,
    keys,
    modify: (entry) => PlanEntry.withChoice(entry, choice),
  })
  return modifyEntries({
    plan: chosen,
    keys: keysWithEditStartMoved({ before: plan, after: chosen }),
    modify: (entry) => PlanEntry.withEdit(entry, Option.none()),
  })
}

/**
 * `plan` with the reviewer's choice cleared for every record under one of
 * `keys`, back to its suggestion, each edit removed whose start that
 * moves: the record's own (`PlanEntry.withChoiceCleared`), and each later
 * record's into the same existing record ({@link keysWithEditStartMoved}).
 */
const reset = (plan: Type, keys: Iterable<RecordKey.Type>): Type => {
  const cleared = modifyEntries({ plan, keys, modify: PlanEntry.withChoiceCleared })
  return modifyEntries({
    plan: cleared,
    keys: keysWithEditStartMoved({ before: plan, after: cleared }),
    modify: (entry) => PlanEntry.withEdit(entry, Option.none()),
  })
}

/** `plan` with the entry of the record under `key` edited to `edit`, or its edit cleared by `None`. */
const setEdit = (plan: Type, key: RecordKey.Type, edit: Option.Option<FhirResource>): Type =>
  modifyEntries({ plan, keys: [key], modify: (entry) => PlanEntry.withEdit(entry, edit) })

/** `plan` with the edit of every record under one of `keys` cleared. */
const clearEdits = (plan: Type, keys: Iterable<RecordKey.Type>): Type =>
  modifyEntries({ plan, keys, modify: (entry) => PlanEntry.withEdit(entry, Option.none()) })

/**
 * The keys of the records edited in `before` whose edit `after`, the plan
 * after a change, no longer holds: the edits the change removes. A choice
 * removes an edit when it moves where the edit starts: the record's own
 * choice (`PlanEntry.withChoice`), or what a record ahead of it contributes
 * to the existing record it merges into (`choose`).
 */
const keysWithEditRemoved = ({
  before,
  after,
}: {
  readonly before: Type
  readonly after: Type
}): readonly RecordKey.Type[] =>
  Arr.filterMap(before.entries, (entry) => {
    const key = RecordKeyed.keyOf(entry)
    return RecordReviewed.isEdited(entry) &&
      Option.exists(get(after, key), (changed) => !RecordReviewed.isEdited(changed))
      ? Option.some(key)
      : Option.none()
  })

export {
  choose,
  clearEdits,
  get,
  has,
  idIfAdded,
  isAwaitingSamePersonAnswer,
  isUndecided,
  keyDecidedBy,
  keysToDecide,
  keysWithEditRemoved,
  make,
  samePersonQuestionAbout,
  terminalChoiceOf,
  terminalEntryOf,
  reset,
  setEdit,
  withEntries,
  withSamePersonAnswer,
  withSamePersonAnswerConfirmed,
}
export type { Type }
