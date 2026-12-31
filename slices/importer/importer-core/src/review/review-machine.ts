/**
 * The Review machine: in it a person reviews a planned batch. It waits on
 * the reviewer. The import runs it at Reviewing.
 *
 * @remarks
 * The reviewer's choices change the batch's plan. Resolve runs inside this
 * machine: its state is the review of the batch (`reviewOf`), made again
 * after each choice through the review's resolution memo
 * (`reviewWithPlan`). When a write is asked and it is ready, the
 * machine hands on the resources its write sends: the import keeps the
 * review, as it holds the machine's state. It gives no side effect.
 *
 * @packageDocumentation
 */
import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, Either, HashSet, Option, pipe } from 'effect'

import {
  ImportPlan,
  type PlannedBatch,
  RecordChoice,
  RecordKeyed,
  type RecordKey,
  RecordReferences,
  RecordReviewed,
  SamePersonQuestion,
} from '../domain/index.ts'
import { applySamePersonAnswer, type SamePersonAnswer } from './apply-same-person-answer.ts'
import { carryChoicesOver } from './carry-choices-over.ts'
import { chooseExisting } from './choose-existing.ts'
import { combineIncomingRecords } from './combine-incoming-records.ts'
import * as ReferenceTarget from './resolve/reference-target.ts'
import { type ReadyWrite, type Review, reviewOf, reviewWithPlan, writeToSendOf } from './review.ts'
import { takeBackSamePersonAnswer } from './take-back-same-person-answer.ts'

/**
 * What the reviewer did.
 *
 * - `ChoiceMade`: `choice` made for the records under `keys`.
 * - `ChoicesReset`: the records under `keys` back to their suggestions.
 * - `ExistingRecordPicked`: `existing`, a server record, picked for the
 *   record under `key` to merge into.
 * - `IncomingRecordsCombined`: several incoming records said to be one. The
 *   records under `otherConstituents` go into the one under `terminal`, and
 *   `editOfTerminal` is that one's edit from then on, made in the same
 *   step: `None` is no edit, and clears one it had.
 * - `SamePersonAnswered`: a `SamePersonQuestion` answered, every choice
 *   `answer` makes in one step (`SamePersonAnswer`).
 * - `SamePersonAnswerTakenBack`: every answer to the question asking about
 *   the record under `key` taken back, in one step.
 * - `RecordEditSet`: the record under `key` edited to `edit`, which
 *   replaces its resource as decoded, or its edit removed by `None`.
 * - `WriteAsked`: Write asked.
 */
type Event = Data.TaggedEnum<{
  ChoiceMade: { readonly keys: readonly RecordKey.Type[]; readonly choice: RecordChoice.Type }
  ChoicesReset: { readonly keys: readonly RecordKey.Type[] }
  ExistingRecordPicked: { readonly key: RecordKey.Type; readonly existing: FhirResourceWithId }
  IncomingRecordsCombined: {
    readonly terminal: RecordKey.Type
    readonly otherConstituents: readonly RecordKey.Type[]
    readonly editOfTerminal: Option.Option<FhirResource>
  }
  SamePersonAnswered: { readonly answer: SamePersonAnswer }
  SamePersonAnswerTakenBack: { readonly key: RecordKey.Type }
  RecordEditSet: { readonly key: RecordKey.Type; readonly edit: Option.Option<FhirResource> }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  WriteAsked: Record<never, never>
}>

const Event = Data.taggedEnum<Event>()

/**
 * The Review machine's state.
 *
 * - `review`: the review of the batch under review. Its plan holds the
 *   reviewer's choices.
 * - `choicesNotCarriedOver`: the keys of the records whose choice the last
 *   read again could not carry over.
 * - `editsNotCarriedOver`: the keys of the records whose edit the last read
 *   again did not carry over. A read again carries no edit over.
 */
interface State {
  readonly review: Review
  readonly choicesNotCarriedOver: readonly RecordKey.Type[]
  readonly editsNotCarriedOver: readonly RecordKey.Type[]
}

/** What the Review machine's apply gives the import: it is unchanged, continues, or hands on the write asked. */
type Outcome = Machine.Outcome<State, never, ReadyWrite, never>

/** The Review machine started reviewing `plannedBatch`, as read: its review (`reviewOf`), with no choices or edits not carried over. */
const startReviewing = (plannedBatch: PlannedBatch): State => ({
  review: reviewOf(plannedBatch),
  choicesNotCarriedOver: [],
  editsNotCarriedOver: [],
})

/**
 * The Review machine back at `review`, with no choices or edits not carried over: a
 * write that failed goes back to the review it was asked from, as it was.
 */
const resumeReviewing = (review: Review): State => ({
  review,
  choicesNotCarriedOver: [],
  editsNotCarriedOver: [],
})

/**
 * A read again started beside the review: the choices and edits not carried over
 * cleared.
 *
 * @remarks
 * The import tells the review so, since the read again is the import's and
 * no event of the reviewer's. It gives the state, not an outcome: the
 * review always continues.
 */
const applyReadAgainStarted = ({ state }: { readonly state: State }): State => ({
  ...state,
  choicesNotCarriedOver: [],
  editsNotCarriedOver: [],
})

/**
 * A read again finished as `plannedBatch`. Like
 * {@link applyReadAgainStarted}, the import tells the review so, and it
 * gives the state.
 *
 * - The batch under review is `plannedBatch`: its file sets, each with
 *   its settings, and the instant the files were first read.
 * - The reviewer's choices are carried over onto its plan
 *   (`carryChoicesOver`). A choice made while the read again ran is carried
 *   over too.
 * - A choice for a record the new plan holds no entry for is not carried
 *   over, nor is one the record as read again no longer allows
 *   (`carryChoicesOver`), such as Save as new for a record with a match it
 *   lacked, whatever its grade. Its key is among the choices not carried
 *   over.
 * - No edit is carried over: the key of each record the reviewer edited is
 *   among the edits not carried over.
 * - The review is the new batch's (`reviewOf`), with a new resolution
 *   memo, as its plan has a new differences memo.
 */
const applyReadAgainFinished = ({
  state,
  plannedBatch,
}: {
  readonly state: State
  readonly plannedBatch: PlannedBatch
}): State => {
  const { plan, keysOfChoicesNotCarriedOver, keysOfEditsNotCarriedOver } = carryChoicesOver({
    from: state.review.plan,
    onto: plannedBatch.plan,
  })
  return {
    review: reviewOf({ ...plannedBatch, plan }),
    choicesNotCarriedOver: keysOfChoicesNotCarriedOver,
    editsNotCarriedOver: keysOfEditsNotCarriedOver,
  }
}

/**
 * The reviewer changed the plan to `plan`: the review continues with the
 * review of the same batch with `plan`, made through the same resolution
 * memo (`reviewWithPlan`), and the choices and edits not carried over cleared.
 *
 * @remarks
 * No event of its own: each event of the reviewer's that changes the plan
 * ends here, with the plan it changes to ({@link planChangedBy}).
 */
const applyPlanChanged = ({
  state,
  plan,
}: {
  readonly state: State
  readonly plan: ImportPlan.Type
}): Outcome =>
  Machine.Outcome.Continues({
    destination: {
      review: reviewWithPlan(state.review, plan),
      choicesNotCarriedOver: [],
      editsNotCarriedOver: [],
    },
    sideEffects: [],
  })

/**
 * The plan `event` changes `state`'s plan to.
 *
 * - `ChoiceMade`: the plan with the choice (`ImportPlan.choose`).
 * - `ChoicesReset`: the plan with the reset (`ImportPlan.reset`).
 * - `ExistingRecordPicked`: the plan with the record merged into the
 *   existing record picked (`chooseExisting`).
 * - `IncomingRecordsCombined`: the plan with the other constituents combined
 *   into the terminal one, and that one's edit set or cleared
 *   (`combineIncomingRecords`).
 * - `SamePersonAnswered`: the plan with the answer's choices
 *   (`applySamePersonAnswer`).
 * - `SamePersonAnswerTakenBack`: the plan with every answer to the question
 *   taken back (`takeBackSamePersonAnswer`).
 * - `RecordEditSet`: the plan with the record edited, or its edit removed
 *   (`ImportPlan.setEdit`).
 *
 * @returns `None` when `event` changes no plan: Write asked, an existing
 *   record picked or an edit for a record the plan holds no entry for, a
 *   pick `chooseExisting` refuses, and a combination `combineIncomingRecords`
 *   refuses, an answer `applySamePersonAnswer` refuses, and the answer
 *   taken back to a question no record under its key is in. So does a choice that combines a record into an incoming
 *   record, which only `IncomingRecordsCombined` and `SamePersonAnswered`
 *   make, and an edit of a
 *   record combined into one, which writes nothing of its own.
 */
const planChangedBy = ({
  state: {
    review: { plan },
  },
  event,
}: {
  readonly state: State
  readonly event: Event
}): Option.Option<ImportPlan.Type> =>
  Event.$match(event, {
    ChoiceMade: ({ keys, choice }) =>
      RecordChoice.is('CombineIntoIncomingRecord')(choice)
        ? Option.none()
        : Option.some(ImportPlan.choose(plan, keys, choice)),
    ChoicesReset: ({ keys }) => Option.some(ImportPlan.reset(plan, keys)),
    ExistingRecordPicked: ({ key, existing }) => chooseExisting(plan, key, existing),
    IncomingRecordsCombined: (combination) =>
      Either.getRight(combineIncomingRecords(plan, combination)),
    SamePersonAnswered: ({ answer }) => Either.getRight(applySamePersonAnswer(plan, answer)),
    SamePersonAnswerTakenBack: ({ key }) =>
      Option.map(SamePersonQuestion.questionAskingAbout(plan, key), (question) =>
        takeBackSamePersonAnswer(plan, question)
      ),
    RecordEditSet: ({ key, edit }) =>
      Option.exists(
        ImportPlan.get(plan, key),
        (entry) => !RecordReviewed.isCombinedIntoIncoming(entry)
      )
        ? Option.some(ImportPlan.setEdit(plan, key, edit))
        : Option.none(),
    WriteAsked: () => Option.none(),
  })

/**
 * A write was asked: hand on its write when it is ready and writes
 * something (`writeToSendOf`). Else nothing changes. The write
 * is the one the review holds: nothing is resolved again.
 */
const applyWriteAsked = ({
  state,
}: {
  readonly state: State
  readonly event: Data.TaggedEnum.Value<Event, 'WriteAsked'>
}): Outcome =>
  pipe(
    writeToSendOf(state.review),
    Option.map((write) => Machine.Outcome.Finished({ handedOn: write })),
    Option.getOrElse(() => Machine.Outcome.Unchanged())
  )

/**
 * `state` after `event`.
 *
 * - A choice, a reset, an existing record picked, records combined, a
 *   question answered or its answer taken back, or a record edited: the
 *   plan it changes to ({@link planChangedBy}), the choices and edits not
 *   carried over cleared ({@link applyPlanChanged}). One that changes no plan
 *   changes nothing.
 * - Write asked: hand on the write, when it is ready.
 */
const apply = ({ state, event }: { readonly state: State; readonly event: Event }): Outcome =>
  event._tag === 'WriteAsked'
    ? applyWriteAsked({ state, event })
    : pipe(
        planChangedBy({ state, event }),
        Option.map((plan) => applyPlanChanged({ state, plan })),
        Option.getOrElse(() => Machine.Outcome.Unchanged())
      )

/**
 * The keys of the records whose edit `event` removes from `state`'s plan:
 * those edited in it whose edit the plan `event` changes it to
 * ({@link planChangedBy}) no longer holds (`ImportPlan.keysWithEditRemoved`).
 * None when `event` changes no plan. Nothing is resolved.
 *
 * @remarks
 * A choice removes an edit when it moves where the edit starts: its own
 * record's, or a later record's into the same existing record.
 */
const editsRemovedBy = ({
  state,
  event,
}: {
  readonly state: State
  readonly event: Event
}): readonly RecordKey.Type[] =>
  pipe(
    planChangedBy({ state, event }),
    Option.match({
      onNone: () => [],
      onSome: (after) => ImportPlan.keysWithEditRemoved({ before: state.review.plan, after }),
    })
  )

/**
 * The keys of the records whose references `event` lands elsewhere: the
 * referrers (`RecordReferences.referrersOf`) of each record that lands
 * elsewhere in the plan `event` changes `state`'s plan to
 * ({@link planChangedBy}, `ReferenceTarget.landsElsewhere`), a set of keys
 * equal by value, so a record that references several of them is one.
 * None when `event` changes no plan. Nothing is resolved.
 *
 * @remarks
 * Resolving the plan `event` changes to resolves each of them again, so
 * how many there are says, before the event is applied, how long applying
 * it takes. A choice that leaves every record where it lands retargets
 * none, whatever it changes.
 */
const referrersRetargetedBy = ({
  state,
  event,
}: {
  readonly state: State
  readonly event: Event
}): HashSet.HashSet<RecordKey.Type> => {
  const {
    review: { plan: before, readAt },
  } = state
  return pipe(
    planChangedBy({ state, event }),
    Option.match({
      onNone: () => HashSet.empty(),
      onSome: (after) =>
        pipe(
          Arr.zip(before.entries, after.entries),
          Arr.filter(([entryBefore, entryAfter]) =>
            ReferenceTarget.landsElsewhere({
              now: readAt,
              before: { plan: before, entry: entryBefore },
              after: { plan: after, entry: entryAfter },
            })
          ),
          Arr.flatMap(([entryBefore]) =>
            RecordReferences.referrersOf(before.recordReferences, RecordKeyed.keyOf(entryBefore))
          ),
          HashSet.fromIterable
        ),
    })
  )
}

export {
  apply,
  applyReadAgainFinished,
  applyReadAgainStarted,
  editsRemovedBy,
  Event,
  referrersRetargetedBy,
  resumeReviewing,
  startReviewing,
}
export type { State }
