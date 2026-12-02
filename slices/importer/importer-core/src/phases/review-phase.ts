/**
 * Review: the phase of an import in which a person reviews a planned
 * batch. It waits on the reviewer.
 *
 * @remarks
 * The reviewer's choices change the batch's plan. Resolve runs inside this
 * phase (`reviewOf`). When Import is asked and the write is ready, the
 * phase hands on the planned batch and the resources its write sends. It
 * gives no side effect.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Data, Match, Option } from 'effect'

import type * as RecordKey from '../pipeline/4-group/record-key.ts'
import * as ImportPlan from '../pipeline/plan/import-plan.ts'
import type { PlannedBatch } from '../pipeline/plan/planned-batch.ts'
import type * as RecordChoice from '../pipeline/plan/record-choice.ts'
import { chooseExisting } from './choose-existing.ts'
import { keepChoices } from './keep-choices.ts'
import { reviewOf, writeToSendOf } from './review.ts'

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
 * Review's state.
 *
 * - `plannedBatch`: the batch under review. Its plan holds the reviewer's
 *   choices.
 * - `choicesNotKept`: the keys of the records whose choice the last read
 *   again could not keep.
 */
interface State {
  readonly plannedBatch: PlannedBatch
  readonly choicesNotKept: readonly RecordKey.Type[]
}

/** What Review hands on when Import is asked: the planned batch, and the resources its write sends. */
interface ReadyToWrite {
  readonly plannedBatch: PlannedBatch
  readonly resources: readonly FhirResourceWithId[]
}

/** What Review's apply gives the import: it continues, or hands on the batch ready to write. */
type Outcome = Machine.Outcome<State, never, ReadyToWrite, never>

/** `plannedBatch` under review, with no choices not kept. */
const start = (plannedBatch: PlannedBatch): State => ({ plannedBatch, choicesNotKept: [] })

/** `state` when a read again starts: it clears the choices not kept. */
const readAgainStarted = (state: State): State => ({ ...state, choicesNotKept: [] })

/**
 * `state` when a read again finishes as `plannedBatch`.
 *
 * - The batch under review is `plannedBatch`: its batch, its settings and
 *   the instant the files were first read.
 * - The reviewer's choices are kept on its plan (`keepChoices`). A choice
 *   made while the read again ran is kept too.
 * - A choice for a record the new plan holds no entry for is not kept. Its
 *   key is among the choices not kept.
 */
const readAgainFinished = (state: State, plannedBatch: PlannedBatch): State => {
  const kept = keepChoices({ from: state.plannedBatch.plan, onto: plannedBatch.plan })
  return {
    plannedBatch: { ...plannedBatch, plan: kept.plan },
    choicesNotKept: kept.keysNoLongerInPlan,
  }
}

/** `state` itself. */
const unchanged = (state: State): Outcome => Machine.Outcome.Continues({ state, sideEffects: [] })

/** `state` with `plan` in place of its plan: a choice of the reviewer. It clears the choices not kept. */
const chosen = (state: State, plan: ImportPlan.Type): Outcome =>
  Machine.Outcome.Continues({
    state: { plannedBatch: { ...state.plannedBatch, plan }, choicesNotKept: [] },
    sideEffects: [],
  })

/**
 * `state` after Import was asked. It hands on the batch and its write's
 * resources when the write is ready and writes something. Else `state`
 * itself. This is the one place the import resolves a plan (`reviewOf`).
 */
const importAsked = (state: State): Outcome =>
  Option.match(writeToSendOf(reviewOf(state.plannedBatch)), {
    onNone: () => unchanged(state),
    onSome: ({ resources }) =>
      Machine.Outcome.Finished({ handedOn: { plannedBatch: state.plannedBatch, resources } }),
  })

/**
 * `state` after `event`.
 *
 * - A choice, a reset or an existing record picked: the plan with it, the
 *   choices not kept cleared. An existing record picked for a record the
 *   plan holds no entry for changes nothing.
 * - Import asked: hand on the batch ready to write, when it is.
 */
const apply = (state: State, event: Event): Outcome =>
  Match.value(event).pipe(
    Match.tag('ChoiceMade', ({ keys, choice }) =>
      chosen(state, ImportPlan.choose(state.plannedBatch.plan, keys, choice))
    ),
    Match.tag('ChoicesReset', ({ keys }) =>
      chosen(state, ImportPlan.reset(state.plannedBatch.plan, keys))
    ),
    Match.tag('ExistingRecordPicked', ({ key, existing }) =>
      Option.match(chooseExisting(state.plannedBatch.plan, key, existing), {
        onNone: () => unchanged(state),
        onSome: (plan) => chosen(state, plan),
      })
    ),
    Match.tag('ImportAsked', () => importAsked(state)),
    Match.exhaustive
  )

export { apply, Event, readAgainFinished, readAgainStarted, start }
export type { ReadyToWrite, State }
