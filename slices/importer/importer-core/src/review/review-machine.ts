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
import { ProvisionalId } from '@wildflowerhealthio/importer-fundamentals'
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, HashSet, Option, pipe } from 'effect'

import {
  ImportPlan,
  type PlannedBatch,
  type RecordChoice,
  RecordKeyed,
  type RecordKey,
  RecordReferences,
} from '../domain/index.ts'
import { chooseExisting, chooseIncoming } from './choose-existing.ts'
import { keepChoices } from './keep-choices.ts'
import * as ReferenceTarget from './resolve/reference-target.ts'
import { type Review, reviewOf, reviewWithPlan, writeToSendOf } from './review.ts'

/**
 * What the reviewer did.
 *
 * - `ChoiceMade`: `choice` made for the records under `keys`.
 * - `ChoicesReset`: the records under `keys` back to their suggestions.
 * - `ExistingRecordPicked`: `existing`, a server record, picked for the
 *   record under `key` to merge into.
 * - `IncomingRecordPicked`: the incoming record under `into` picked for the
 *   record under `key` to merge into.
 * - `RecordEditSet`: the record under `key` edited to `edit`, which
 *   replaces its resource as decoded, or its edit removed by `None`.
 * - `WriteAsked`: Write asked.
 */
type Event = Data.TaggedEnum<{
  ChoiceMade: { readonly keys: readonly RecordKey.Type[]; readonly choice: RecordChoice.Type }
  ChoicesReset: { readonly keys: readonly RecordKey.Type[] }
  ExistingRecordPicked: { readonly key: RecordKey.Type; readonly existing: FhirResourceWithId }
  IncomingRecordPicked: { readonly key: RecordKey.Type; readonly into: RecordKey.Type }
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

/** What the Review machine's apply gives the import: it is unchanged, continues, or hands on the resources of the write asked. */
type Outcome = Machine.Outcome<State, never, readonly FhirResourceWithId[], never>

/** The Review machine started reviewing `plannedBatch`, as read: its review (`reviewOf`), with no choices or edits not kept. */
const startReviewing = (plannedBatch: PlannedBatch): State => ({
  review: reviewOf(plannedBatch),
  choicesNotKept: [],
  editsNotKept: [],
})

/**
 * The Review machine back at `review`, with no choices or edits not kept: a
 * write that failed goes back to the review it was asked from, as it was.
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
 * - The batch under review is `plannedBatch`: its file sets, each with
 *   its settings, and the instant the files were first read.
 * - The reviewer's choices are kept on its plan (`keepChoices`). A choice
 *   made while the read again ran is kept too.
 * - A choice for a record the new plan holds no entry for is not kept, nor
 *   is a Save as new for a record read again with an identity match it
 *   lacked. Its key is among the choices not kept.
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
  const { plan, keysOfChoicesNotKept, keysOfEditsNotKept } = keepChoices({
    from: state.review.plan,
    onto: plannedBatch.plan,
  })
  return {
    review: reviewOf({ ...plannedBatch, plan }),
    choicesNotKept: keysOfChoicesNotKept,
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
      choicesNotKept: [],
      editsNotKept: [],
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
 * - `IncomingRecordPicked`: the plan with the record merged into the
 *   incoming record picked (`chooseIncoming`).
 * - `RecordEditSet`: the plan with the record edited, or its edit removed
 *   (`ImportPlan.setEdit`).
 *
 * @returns `None` when `event` changes no plan: Write asked, an existing
 *   record picked or an edit for a record the plan holds no entry for, and
 *   an incoming record picked that the record cannot merge into.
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
    ChoiceMade: ({ keys, choice }) => Option.some(ImportPlan.choose(plan, keys, choice)),
    ChoicesReset: ({ keys }) => Option.some(ImportPlan.reset(plan, keys)),
    ExistingRecordPicked: ({ key, existing }) =>
      chooseExisting(ProvisionalId.randomResourceId, plan, key, existing),
    IncomingRecordPicked: ({ key, into }) => chooseIncoming(plan, key, into),
    RecordEditSet: ({ key, edit }) =>
      ImportPlan.has(plan, key) ? Option.some(ImportPlan.setEdit(plan, key, edit)) : Option.none(),
    WriteAsked: () => Option.none(),
  })

/**
 * A write was asked: hand on its write's resources when the write is ready
 * and writes something (`writeToSendOf`). Else nothing changes. The write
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
    Option.map(({ resources }) => Machine.Outcome.Finished({ handedOn: resources })),
    Option.getOrElse(() => Machine.Outcome.Unchanged())
  )

/**
 * `state` after `event`.
 *
 * - A choice, a reset, a record picked to merge into or a record edited: the
 *   plan it changes to ({@link planChangedBy}), the choices and edits not
 *   kept cleared ({@link applyPlanChanged}). One that changes no plan
 *   changes nothing.
 * - Write asked: hand on the resources of the write, when it is ready.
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
 * record's, a later record's into the same record, or that of a record
 * merged into its own. An edit removes those of the records merged into its
 * own.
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
