/**
 * The Review machine: in it a person reviews a planned batch. It waits on
 * the reviewer. The import runs it at Reviewing.
 *
 * @remarks
 * The reviewer's choices change the batch's plan. Resolve runs inside this
 * machine: its state is the review of the batch (`reviewOf`), made again
 * after each choice through the review's resolution memo
 * (`reviewWithPlan`). When a write is asked and it is ready, the
 * machine hands on the review and the resources its write sends. It gives
 * no side effect.
 *
 * @packageDocumentation
 */
import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, Option, pipe } from 'effect'

import {
  ImportPlan,
  PlanEntry,
  type PlannedBatch,
  RecordChoice,
  type RecordKey,
} from '../domain/index.ts'
import { chooseExisting } from './choose-existing.ts'
import { keepChoices } from './keep-choices.ts'
import { type Review, reviewOf, reviewWithPlan, writeToSendOf } from './review.ts'

/**
 * What the reviewer did.
 *
 * - `ChoiceMade`: `choice` made for the records under `keys`.
 * - `ChoicesReset`: the records under `keys` back to their suggestions.
 * - `ExistingRecordPicked`: `existing`, a server record, picked for the
 *   record under `key` to merge into.
 * - `RecordEditSet`: the record under `key` edited to `edit`, which
 *   replaces its resource as decoded, or its edit removed by `None`.
 * - `WriteAsked`: Write asked.
 */
type Event = Data.TaggedEnum<{
  ChoiceMade: { readonly keys: readonly RecordKey.Type[]; readonly choice: RecordChoice.Type }
  ChoicesReset: { readonly keys: readonly RecordKey.Type[] }
  ExistingRecordPicked: { readonly key: RecordKey.Type; readonly existing: FhirResourceWithId }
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
 * - `choicesNotKept`: the keys of the records whose choice the last read
 *   again could not keep.
 * - `editsNotKept`: the keys of the records whose edit the last read again
 *   did not keep. A read again keeps no edit.
 */
interface State {
  readonly review: Review
  readonly choicesNotKept: readonly RecordKey.Type[]
  readonly editsNotKept: readonly RecordKey.Type[]
}

/** What the Review machine hands on when a write is asked: the review, and the resources its write sends. */
interface ReadyToWrite {
  readonly review: Review
  readonly resources: readonly FhirResourceWithId[]
}

/** What the Review machine's apply gives the import: it is unchanged, continues, or hands on the batch ready to write. */
type Outcome = Machine.Outcome<State, never, ReadyToWrite, never>

/** The Review machine started reviewing `plannedBatch`, as read: its review (`reviewOf`), with no choices or edits not kept. */
const startReviewing = (plannedBatch: PlannedBatch): State => ({
  review: reviewOf(plannedBatch),
  choicesNotKept: [],
  editsNotKept: [],
})

/**
 * The Review machine back at `review`, with no choices or edits not kept: a
 * write that failed goes back to the review it was handed on from, as it
 * was.
 */
const resumeReviewing = (review: Review): State => ({
  review,
  choicesNotKept: [],
  editsNotKept: [],
})

/**
 * A read again started beside the review: the choices and edits not kept
 * cleared.
 *
 * @remarks
 * The import tells the review so, since the read again is the import's and
 * no event of the reviewer's. It gives the state, not an outcome: the
 * review always continues.
 */
const applyReadAgainStarted = ({ state }: { readonly state: State }): State => ({
  ...state,
  choicesNotKept: [],
  editsNotKept: [],
})

/**
 * A read again finished as `plannedBatch`. Like
 * {@link applyReadAgainStarted}, the import tells the review so, and it
 * gives the state.
 *
 * - The batch under review is `plannedBatch`: its batch, its settings and
 *   the instant the files were first read.
 * - The reviewer's choices are kept on its plan (`keepChoices`). A choice
 *   made while the read again ran is kept too.
 * - A choice for a record the new plan holds no entry for is not kept. Its
 *   key is among the choices not kept.
 * - No edit is kept: the key of each record the reviewer edited is among
 *   the edits not kept.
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
  const { plan, keysNoLongerInPlan, keysOfEditsNotKept } = keepChoices({
    from: state.review.plan,
    onto: plannedBatch.plan,
  })
  return {
    review: reviewOf({ ...plannedBatch, plan }),
    choicesNotKept: keysNoLongerInPlan,
    editsNotKept: keysOfEditsNotKept,
  }
}

/**
 * The reviewer changed the plan to `plan`: the review continues with the
 * review of the same batch with `plan`, made through the same resolution
 * memo (`reviewWithPlan`), and the choices and edits not kept cleared.
 *
 * @remarks
 * No event of its own: each event of the reviewer's that changes the plan
 * ends here, with the plan it gives.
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
      choicesNotKept: [],
      editsNotKept: [],
    },
    sideEffects: [],
  })

/**
 * `plan` with `choice` for every record under one of `keys`
 * (`ImportPlan.choose`). A merge that removes a record's edit is a pick of
 * its existing record instead (`chooseExisting`): the merge was offered
 * with the fields that fill a gap among the edit's differences, and the
 * fields it takes are read off the record's own resource once the edit is
 * gone.
 */
const planWithChoice = (
  plan: ImportPlan.Type,
  keys: readonly RecordKey.Type[],
  choice: RecordChoice.Type
): ImportPlan.Type =>
  RecordChoice.is('MergeIntoExistingRecord')(choice)
    ? Arr.reduce(keys, plan, (planSoFar, key) =>
        Option.exists(ImportPlan.get(planSoFar, key), (entry) =>
          PlanEntry.removesEdit(entry, PlanEntry.withChoice(entry, choice))
        )
          ? Option.getOrElse(chooseExisting(planSoFar, key, choice.existing), () => planSoFar)
          : ImportPlan.choose(planSoFar, [key], choice)
      )
    : ImportPlan.choose(plan, keys, choice)

/** A choice was made: the plan with it ({@link planWithChoice}, {@link applyPlanChanged}). */
const applyChoiceMade = ({
  state,
  event: { keys, choice },
}: {
  readonly state: State
  readonly event: Data.TaggedEnum.Value<Event, 'ChoiceMade'>
}): Outcome => applyPlanChanged({ state, plan: planWithChoice(state.review.plan, keys, choice) })

/** Choices were reset: the plan with the reset (`ImportPlan.reset`, {@link applyPlanChanged}). */
const applyChoicesReset = ({
  state,
  event: { keys },
}: {
  readonly state: State
  readonly event: Data.TaggedEnum.Value<Event, 'ChoicesReset'>
}): Outcome => applyPlanChanged({ state, plan: ImportPlan.reset(state.review.plan, keys) })

/**
 * An existing record was picked: the plan with the record merged into it
 * (`chooseExisting`, {@link applyPlanChanged}). Nothing changes when the
 * plan holds no entry for the record.
 */
const applyExistingRecordPicked = ({
  state,
  event: { key, existing },
}: {
  readonly state: State
  readonly event: Data.TaggedEnum.Value<Event, 'ExistingRecordPicked'>
}): Outcome =>
  pipe(
    chooseExisting(state.review.plan, key, existing),
    Option.map((plan) => applyPlanChanged({ state, plan })),
    Option.getOrElse(() => Machine.Outcome.Unchanged())
  )

/**
 * A record was edited, or its edit removed: the plan with it
 * (`ImportPlan.setEdit`, {@link applyPlanChanged}). Nothing changes when
 * the plan holds no entry for the record.
 */
const applyRecordEditSet = ({
  state,
  event: { key, edit },
}: {
  readonly state: State
  readonly event: Data.TaggedEnum.Value<Event, 'RecordEditSet'>
}): Outcome =>
  ImportPlan.has(state.review.plan, key)
    ? applyPlanChanged({ state, plan: ImportPlan.setEdit(state.review.plan, key, edit) })
    : Machine.Outcome.Unchanged()

/**
 * A write was asked: hand on the review and its write's resources when the
 * write is ready and writes something (`writeToSendOf`). Else nothing
 * changes. The write is the one the review holds: nothing is resolved
 * again.
 */
const applyWriteAsked = ({
  state,
}: {
  readonly state: State
  readonly event: Data.TaggedEnum.Value<Event, 'WriteAsked'>
}): Outcome =>
  pipe(
    writeToSendOf(state.review),
    Option.map(({ resources }) =>
      Machine.Outcome.Finished({ handedOn: { review: state.review, resources } })
    ),
    Option.getOrElse(() => Machine.Outcome.Unchanged())
  )

/**
 * `state` after `event`.
 *
 * - A choice, a reset, an existing record picked or a record edited: the
 *   plan with it, the choices and edits not kept cleared. An existing
 *   record picked, or an edit, for a record the plan holds no entry for
 *   changes nothing.
 * - Write asked: hand on the batch ready to write, when it is.
 */
// oxlint-disable no-shadow -- each match case's `event` is the outer one, narrowed
const apply = ({ state, event }: { readonly state: State; readonly event: Event }): Outcome =>
  Event.$match(event, {
    ChoiceMade: (event) => applyChoiceMade({ state, event }),
    ChoicesReset: (event) => applyChoicesReset({ state, event }),
    ExistingRecordPicked: (event) => applyExistingRecordPicked({ state, event }),
    RecordEditSet: (event) => applyRecordEditSet({ state, event }),
    WriteAsked: (event) => applyWriteAsked({ state, event }),
  })
// oxlint-enable no-shadow

export {
  apply,
  applyReadAgainFinished,
  applyReadAgainStarted,
  Event,
  resumeReviewing,
  startReviewing,
}
export type { ReadyToWrite, State }
