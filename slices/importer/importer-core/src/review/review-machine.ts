/**
 * The Review machine: in it a person reviews a planned batch. It waits on
 * the reviewer. The import runs it at Reviewing.
 *
 * @remarks
 * The reviewer's choices change the batch's plan. Resolve runs inside this
 * machine: its state is the review of the batch (`reviewOf`), made again
 * after each choice through the review's resolution memo
 * (`reviewWithPlan`). When Import is asked and the write is ready, the
 * machine hands on the review and the resources its write sends. It gives
 * no side effect.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Data, Option } from 'effect'

import {
  ImportPlan,
  type PlannedBatch,
  type RecordChoice,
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
 * - `ImportAsked`: Import asked.
 */
type Event = Data.TaggedEnum<{
  ChoiceMade: { readonly keys: readonly RecordKey.Type[]; readonly choice: RecordChoice.Type }
  ChoicesReset: { readonly keys: readonly RecordKey.Type[] }
  ExistingRecordPicked: { readonly key: RecordKey.Type; readonly existing: FhirResourceWithId }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ImportAsked: Record<never, never>
}>

const Event = Data.taggedEnum<Event>()

/**
 * The Review machine's state.
 *
 * - `review`: the review of the batch under review. Its plan holds the
 *   reviewer's choices.
 * - `choicesNotKept`: the keys of the records whose choice the last read
 *   again could not keep.
 */
interface State {
  readonly review: Review
  readonly choicesNotKept: readonly RecordKey.Type[]
}

/** What the Review machine hands on when Import is asked: the review, and the resources its write sends. */
interface ReadyToWrite {
  readonly review: Review
  readonly resources: readonly FhirResourceWithId[]
}

/** What the Review machine's apply gives the import: it is unchanged, continues, or hands on the batch ready to write. */
type Outcome = Machine.Outcome<State, never, ReadyToWrite, never>

/** The Review machine started reviewing `plannedBatch`, as read: its review (`reviewOf`), with no choices not kept. */
const startReviewing = (plannedBatch: PlannedBatch): State => ({
  review: reviewOf(plannedBatch),
  choicesNotKept: [],
})

/**
 * The Review machine back at `review`, with no choices not kept: a write
 * that failed goes back to the review it was handed on from, as it was.
 */
const resumeReviewing = (review: Review): State => ({ review, choicesNotKept: [] })

/**
 * A read again started beside the review: the choices not kept cleared.
 *
 * @remarks
 * The import tells the review so, since the read again is the import's and
 * no event of the reviewer's. It gives the state, not an outcome: the
 * review always continues.
 */
const applyReadAgainStarted = ({ state }: { readonly state: State }): State => ({
  ...state,
  choicesNotKept: [],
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
  const { plan, keysNoLongerInPlan } = keepChoices({
    from: state.review.plan,
    onto: plannedBatch.plan,
  })
  return { review: reviewOf({ ...plannedBatch, plan }), choicesNotKept: keysNoLongerInPlan }
}

/** A choice was made: the review of the plan with it (`reviewWithPlan`), the choices not kept cleared. */
const applyChoiceMade = ({
  state,
  event,
}: {
  readonly state: State
  readonly event: Data.TaggedEnum.Value<Event, 'ChoiceMade'>
}): Outcome =>
  Machine.Outcome.Continues({
    destination: {
      review: reviewWithPlan(
        state.review,
        ImportPlan.choose(state.review.plan, event.keys, event.choice)
      ),
      choicesNotKept: [],
    },
    sideEffects: [],
  })

/** Choices were reset: the review of the plan with the reset (`reviewWithPlan`), the choices not kept cleared. */
const applyChoicesReset = ({
  state,
  event,
}: {
  readonly state: State
  readonly event: Data.TaggedEnum.Value<Event, 'ChoicesReset'>
}): Outcome =>
  Machine.Outcome.Continues({
    destination: {
      review: reviewWithPlan(state.review, ImportPlan.reset(state.review.plan, event.keys)),
      choicesNotKept: [],
    },
    sideEffects: [],
  })

/**
 * An existing record was picked: the review of the plan with the record
 * merged into it (`chooseExisting`, `reviewWithPlan`), the choices not kept
 * cleared. Nothing changes when the plan holds no entry for the record.
 */
const applyExistingRecordPicked = ({
  state,
  event,
}: {
  readonly state: State
  readonly event: Data.TaggedEnum.Value<Event, 'ExistingRecordPicked'>
}): Outcome =>
  Option.match(chooseExisting(state.review.plan, event.key, event.existing), {
    onNone: () => Machine.Outcome.Unchanged(),
    onSome: (plan) =>
      Machine.Outcome.Continues({
        destination: { review: reviewWithPlan(state.review, plan), choicesNotKept: [] },
        sideEffects: [],
      }),
  })

/**
 * Import was asked: hand on the review and its write's resources when the
 * write is ready and writes something (`writeToSendOf`). Else nothing
 * changes. The write is the one the review holds: nothing is resolved
 * again.
 */
const applyImportAsked = ({
  state,
}: {
  readonly state: State
  readonly event: Data.TaggedEnum.Value<Event, 'ImportAsked'>
}): Outcome =>
  Option.match(writeToSendOf(state.review), {
    onNone: () => Machine.Outcome.Unchanged(),
    onSome: ({ resources }) =>
      Machine.Outcome.Finished({ handedOn: { review: state.review, resources } }),
  })

/**
 * `state` after `event`.
 *
 * - A choice, a reset or an existing record picked: the plan with it, the
 *   choices not kept cleared. An existing record picked for a record the
 *   plan holds no entry for changes nothing.
 * - Import asked: hand on the batch ready to write, when it is.
 */
// oxlint-disable no-shadow -- each match case's `event` is the outer one, narrowed
const apply = ({ state, event }: { readonly state: State; readonly event: Event }): Outcome =>
  Event.$match(event, {
    ChoiceMade: (event) => applyChoiceMade({ state, event }),
    ChoicesReset: (event) => applyChoicesReset({ state, event }),
    ExistingRecordPicked: (event) => applyExistingRecordPicked({ state, event }),
    ImportAsked: (event) => applyImportAsked({ state, event }),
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
