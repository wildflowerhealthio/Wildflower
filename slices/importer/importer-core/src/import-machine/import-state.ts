/**
 * An import's state: every format's settings beside the phase the import
 * is at. Events change it only through the import's apply (`apply.ts`).
 *
 * @remarks
 * The import is the one place that knows the phases and more than one
 * machine. It holds what is between and beyond the machines: the
 * settings, starting over, the read again beside a review, and the
 * failures of the last read again and the last write. It holds no list
 * of picks: they ride in `FilesPicked` and in the Planning machine's
 * `ReadFiles`, and once read, each format's copies hold the picks it
 * claimed (`FormatCopies`' `files`).
 *
 * @packageDocumentation
 */
import type { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Data, type Option } from 'effect'

import type { FormatSettings } from '../formats/index.ts'
import type { PlanningMachine } from '../planning/index.ts'
import type { Review, ReviewMachine } from '../review/index.ts'
import type { WriteFailure, WritingMachine } from '../writing/index.ts'
import type { SideEffect } from './import-side-effect.ts'

/**
 * The phase an import is at, and what each holds.
 *
 * - `Picking`: the files are chosen.
 * - `Planning`: the picks are read and planned, by the Planning machine.
 * - `Failed`: the planning failed. It waits for Start over.
 * - `Reviewing`: the planned batch is reviewed, in the Review machine.
 *   Beside the review: a read again under way, in the Planning machine;
 *   the side effect of the last read again that failed, until the next
 *   one starts; and why the last write did not end in an import.
 * - `Writing`: the review's write is sent, and its answer awaited, by the
 *   Writing machine. It keeps the review the write was handed on from, and
 *   the last read again's failure, for the review a failed write goes back
 *   to.
 * - `Done`: the review's write is written. It keeps the review.
 */
type Phase = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Picking: Record<never, never>
  Planning: { readonly planning: PlanningMachine.State }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Failed: Record<never, never>
  Reviewing: {
    readonly reviewing: ReviewMachine.State
    readonly readAgain: Option.Option<PlanningMachine.State>
    readonly lastReadAgainFailure: Option.Option<PlanningMachine.SideEffect>
    readonly lastWriteFailure: Option.Option<WriteFailure.Type>
  }
  Writing: {
    readonly review: Review
    readonly writing: WritingMachine.State
    readonly lastReadAgainFailure: Option.Option<PlanningMachine.SideEffect>
  }
  Done: { readonly review: Review }
}>

const Phase = Data.taggedEnum<Phase>()

/** An import's state: one member per phase. */
type State = {
  [K in Phase['_tag']]: {
    /** Every format's settings, as last set: what the next read runs under. */
    readonly settings: FormatSettings
    readonly phase: Data.TaggedEnum.Value<Phase, K>
  }
}[Phase['_tag']]

/** The import at phase `K`. */
type StateAt<K extends Phase['_tag']> = Extract<State, { readonly phase: { readonly _tag: K } }>

/** The transition an event makes in an import: the state it leads to, and the side effects to run. */
type Transition = Machine.Transition<State, SideEffect>

/** A new import, choosing files, with every format's settings `settings`. */
const initial = (settings: FormatSettings): State => ({ settings, phase: Phase.Picking() })

export { initial, Phase }
export type { State, StateAt, Transition }
