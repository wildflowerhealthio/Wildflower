/**
 * An import's state: the phase the import is at. Events change it only
 * through the import's apply (`apply.ts`).
 *
 * @remarks
 * The import is the one place that knows the phases and more than one
 * machine. It holds what is between and beyond the machines: each file
 * set's requested settings, starting over, the read again beside a review, and the
 * failures of the last read again and the last write. It holds no list
 * of picks: they ride in `FilesPicked` and in the Planning machine's
 * `ReadFiles`, and once read, each file set holds its picks (its
 * `pickedFiles`).
 *
 * @packageDocumentation
 */
import type { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Data, type Option } from 'effect'

import type { RequestedSettings } from '../domain/index.ts'
import type { PlanningMachine } from '../planning/index.ts'
import type { ReviewMachine } from '../review/index.ts'
import type { WriteFailure, WritingMachine } from '../writing/index.ts'
import type { SideEffect } from './import-side-effect.ts'

/**
 * An import's state: the phase it is at, and what each holds.
 *
 * - `Picking`: the files are chosen.
 * - `Planning`: the picks are read and planned, by the Planning machine.
 * - `Failed`: the planning failed. It waits for Start over.
 * - `Reviewing`: the planned batch is reviewed, in the Review machine.
 *   Beside the review: each file set's requested settings; a read again
 *   under way, in the Planning machine; the side effect of the last read
 *   again that failed, until the next one starts; and why the last write
 *   did not end in an import.
 * - `Writing`: the review's write is sent, and its answer awaited, by the
 *   Writing machine. It keeps the Review machine's state the write was
 *   asked from, each file set's requested settings, and the last read
 *   again's failure, for the review a failed write goes back to.
 * - `Done`: the review's write is written. It keeps the Review machine's
 *   state the write was asked from.
 *
 * The three phases that hold a review hold it alike: the Review machine's
 * state, under `reviewing`.
 */
type State = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Picking: Record<never, never>
  Planning: { readonly planning: PlanningMachine.State }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Failed: Record<never, never>
  Reviewing: {
    readonly reviewing: ReviewMachine.State
    readonly requestedSettings: RequestedSettings.Type
    readonly readAgain: Option.Option<PlanningMachine.State>
    readonly lastReadAgainFailure: Option.Option<PlanningMachine.SideEffect>
    readonly lastWriteFailure: Option.Option<WriteFailure.Type>
  }
  Writing: {
    readonly reviewing: ReviewMachine.State
    readonly writing: WritingMachine.State
    readonly requestedSettings: RequestedSettings.Type
    readonly lastReadAgainFailure: Option.Option<PlanningMachine.SideEffect>
  }
  Done: { readonly reviewing: ReviewMachine.State }
}>

const State = Data.taggedEnum<State>()

/**
 * The transition an event makes in an import: the state it leads to, and
 * the side effects to run, `Machine.AbortRunning` among them when it
 * replaces or drops a read or a plan under way.
 */
type Transition = Machine.Transition<State, SideEffect | Machine.AbortRunning>

/** A new import, choosing files. */
const initial: State = State.Picking()

export { initial, State }
export type { Transition }
