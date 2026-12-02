/**
 * An import's state: every format's settings beside the phase the import
 * is at, changed only by events through one pure function ({@link apply}).
 *
 * @remarks
 * The import is the one place that knows more than one phase. It holds
 * what is between and beyond them: the picks, the settings, starting
 * over, the read again beside a review, and the last write's failure. A
 * phase's own events go to its own apply. What a phase hands on, or why it
 * failed, decides the phase that follows.
 *
 * @packageDocumentation
 */
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, Function, Match, Option } from 'effect'

import * as PlanningPhase from '../phases/planning-phase.ts'
import * as ReviewPhase from '../phases/review-phase.ts'
import * as WritingPhase from '../phases/writing-phase.ts'
import type * as WriteFailure from '../pipeline/8-write/write-failure.ts'
import type { PlannedBatch } from '../pipeline/plan/planned-batch.ts'
import type { FormatSettings } from '../registry.ts'
import type * as ImportEvent from './import-event.ts'
import * as ImportSideEffect from './import-side-effect.ts'

/**
 * The phase an import is at, and what each holds.
 *
 * - `Picking`: the files are chosen.
 * - `Planning`: the picks are read and matched.
 * - `Failed`: the planning failed. It waits for Start over.
 * - `Reviewing`: the planned batch is reviewed. Beside the review: a read
 *   again under way, and why the last write did not end in an import.
 * - `Writing`: the planned batch's write is sent, and its answer awaited.
 * - `Done`: the planned batch is written.
 */
type Phase = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Picking: Record<never, never>
  Planning: { readonly planning: PlanningPhase.State }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Failed: Record<never, never>
  Reviewing: {
    readonly review: ReviewPhase.State
    readonly readingAgain: Option.Option<PlanningPhase.State>
    readonly lastWriteFailure: Option.Option<WriteFailure.Type>
  }
  Writing: { readonly plannedBatch: PlannedBatch; readonly writing: WritingPhase.State }
  Done: { readonly plannedBatch: PlannedBatch }
}>

const Phase = Data.taggedEnum<Phase>()

/** The import at Planning. */
type Planning = Data.TaggedEnum.Value<Phase, 'Planning'>
/** The import at Reviewing. */
type Reviewing = Data.TaggedEnum.Value<Phase, 'Reviewing'>
/** The import at Writing. */
type Writing = Data.TaggedEnum.Value<Phase, 'Writing'>

/** An import's state. */
interface Type {
  /** Every format's settings, as last set: what the next read runs under. */
  readonly settings: FormatSettings
  readonly phase: Phase
}

/** What an event does to an import: its next state, and the side effects to run. */
type Applied = Machine.Applied<Type, ImportSideEffect.Type>

/** What an event does at a phase: the next phase, and the side effects to run. */
type Moved = Machine.Applied<Phase, ImportSideEffect.Type>

/** A new import, choosing files, with every format's settings `settings`. */
const initial = (settings: FormatSettings): Type => ({ settings, phase: Phase.Picking() })

/** `phase`, with no side effect. */
const at = (phase: Phase): Moved => ({ state: phase, sideEffects: [] })

/** Planning's side effects, as the import's. */
const planningSideEffects = (
  sideEffects: readonly PlanningPhase.SideEffect[]
): readonly ImportSideEffect.Type[] =>
  sideEffects.map((sideEffect) => ImportSideEffect.Planning({ sideEffect }))

/** Writing's side effects, as the import's. */
const writingSideEffects = (
  sideEffects: readonly WritingPhase.SideEffect[]
): readonly ImportSideEffect.Type[] =>
  sideEffects.map((sideEffect) => ImportSideEffect.Writing({ sideEffect }))

/** `plannedBatch` under review, with nothing read again, and the last write's failure `lastWriteFailure`. */
const reviewingFrom = (
  plannedBatch: PlannedBatch,
  lastWriteFailure: Option.Option<WriteFailure.Type>
): Phase =>
  Phase.Reviewing({
    review: ReviewPhase.start(plannedBatch),
    readingAgain: Option.none(),
    lastWriteFailure,
  })

/** `phase` with `review` and `readingAgain` in place of its own. It keeps the last write's failure. */
const reviewingWith = (
  phase: Reviewing,
  review: ReviewPhase.State,
  readingAgain: Option.Option<PlanningPhase.State>
): Phase => Phase.Reviewing({ review, readingAgain, lastWriteFailure: phase.lastWriteFailure })

/**
 * A read again started at `phase` under `settings`
 * (`PlanningPhase.again`). It overtakes a read again under way, and clears
 * the choices not kept.
 */
const readAgainStarted = (settings: FormatSettings, phase: Reviewing): Moved => {
  const started = PlanningPhase.again(settings, phase.review.plannedBatch)
  return {
    state: reviewingWith(
      phase,
      ReviewPhase.readAgainStarted(phase.review),
      Option.some(started.state)
    ),
    sideEffects: planningSideEffects(started.sideEffects),
  }
}

/**
 * `event` applied to the read again `readingAgain` under way at `phase`.
 * When it finishes, its planned batch is under review, with the reviewer's
 * choices kept. When it fails, the review stays as it was.
 */
const readAgainMoved = (
  phase: Reviewing,
  readingAgain: PlanningPhase.State,
  event: PlanningPhase.Event
): Moved =>
  Machine.Outcome.$match(PlanningPhase.apply(readingAgain, event), {
    Continues: ({ state, sideEffects }) => ({
      state:
        state === readingAgain ? phase : reviewingWith(phase, phase.review, Option.some(state)),
      sideEffects: planningSideEffects(sideEffects),
    }),
    Finished: ({ handedOn }) =>
      at(
        reviewingWith(phase, ReviewPhase.readAgainFinished(phase.review, handedOn), Option.none())
      ),
    Failed: () => at(reviewingWith(phase, phase.review, Option.none())),
  })

/**
 * The reviewer's `event` at `phase`. Import asked while a read again is
 * under way changes nothing. When Review hands on the batch ready to
 * write, Writing starts on its resources.
 */
const reviewed = (phase: Reviewing, event: ReviewPhase.Event): Moved => {
  if (event._tag === 'ImportAsked' && Option.isSome(phase.readingAgain)) return at(phase)
  return Machine.Outcome.$match(ReviewPhase.apply(phase.review, event), {
    Continues: ({ state }) =>
      at(state === phase.review ? phase : reviewingWith(phase, state, phase.readingAgain)),
    Finished: ({ handedOn: { plannedBatch, resources } }) => {
      const started = WritingPhase.start(resources)
      return {
        state: Phase.Writing({ plannedBatch, writing: started.state }),
        sideEffects: writingSideEffects(started.sideEffects),
      }
    },
    Failed: ({ failure }) => Function.absurd(failure),
  })
}

/**
 * `event` at Planning. When Planning finishes, its planned batch is under
 * review. When it fails, the import is at Failed.
 */
const atPlanning = (phase: Planning, event: ImportEvent.Type): Moved =>
  event._tag !== 'Planning'
    ? at(phase)
    : Machine.Outcome.$match(PlanningPhase.apply(phase.planning, event.event), {
        Continues: ({ state, sideEffects }) => ({
          state: state === phase.planning ? phase : Phase.Planning({ planning: state }),
          sideEffects: planningSideEffects(sideEffects),
        }),
        Finished: ({ handedOn }) => at(reviewingFrom(handedOn, Option.none())),
        Failed: () => at(Phase.Failed()),
      })

/**
 * `event` at Reviewing, every format's settings being `settings`.
 *
 * - A settings change or a read again asked: a read again starts.
 * - Planning's event: to the read again under way, if any.
 * - The reviewer's event: to Review.
 */
const atReviewing = (settings: FormatSettings, phase: Reviewing, event: ImportEvent.Type): Moved =>
  Match.value(event).pipe(
    Match.tag('SettingsChanged', 'ReadAgainAsked', () => readAgainStarted(settings, phase)),
    Match.tag('Planning', ({ event: planningEvent }) =>
      Option.match(phase.readingAgain, {
        onNone: () => at(phase),
        onSome: (readingAgain) => readAgainMoved(phase, readingAgain, planningEvent),
      })
    ),
    Match.tag('Review', ({ event: reviewEvent }) => reviewed(phase, reviewEvent)),
    Match.orElse(() => at(phase))
  )

/**
 * `event` at Writing. When Writing finishes, the import is done. When it
 * fails, the planned batch is under review again, with why.
 */
const atWriting = (phase: Writing, event: ImportEvent.Type): Moved =>
  event._tag !== 'Writing'
    ? at(phase)
    : Machine.Outcome.$match(WritingPhase.apply(phase.writing, event.event), {
        Continues: ({ state, sideEffects }) => ({
          state:
            state === phase.writing
              ? phase
              : Phase.Writing({ plannedBatch: phase.plannedBatch, writing: state }),
          sideEffects: writingSideEffects(sideEffects),
        }),
        Finished: () => at(Phase.Done({ plannedBatch: phase.plannedBatch })),
        Failed: ({ failure }) => at(reviewingFrom(phase.plannedBatch, Option.some(failure))),
      })

/** `event` at the phase `phase`, every format's settings being `settings`. */
const atPhase = (settings: FormatSettings, phase: Phase, event: ImportEvent.Type): Moved =>
  Phase.$match(phase, {
    Picking: () => at(phase),
    Planning: (planning) => atPlanning(planning, event),
    Failed: () => at(phase),
    Reviewing: (reviewing) => atReviewing(settings, reviewing, event),
    Writing: (writing) => atWriting(writing, event),
    Done: () => at(phase),
  })

/**
 * `event` at `phase`, every format's settings being `settings`.
 *
 * - `StartedOver`: from any phase but Picking, Picking.
 * - `FilesPicked` with picks, from any phase: Planning, with its read to
 *   run. With no picks, nothing.
 * - Any other event: to the phase the import is at.
 */
const moved = (settings: FormatSettings, phase: Phase, event: ImportEvent.Type): Moved =>
  Match.value(event).pipe(
    Match.tag('StartedOver', () => at(phase._tag === 'Picking' ? phase : Phase.Picking())),
    Match.tag('FilesPicked', ({ picks }) => {
      if (!Arr.isNonEmptyReadonlyArray(picks)) return at(phase)
      const started = PlanningPhase.fromPicks(settings, picks)
      return {
        state: Phase.Planning({ planning: started.state }),
        sideEffects: planningSideEffects(started.sideEffects),
      }
    }),
    Match.orElse(() => atPhase(settings, phase, event))
  )

/**
 * `state` after `event`, and the side effects to run. `state` itself and
 * none when the event changes nothing.
 *
 * @remarks
 * A `SettingsChanged` sets one format's settings, then goes to the phase
 * like any event. An event for a phase the import is not at changes
 * nothing.
 */
const apply = (state: Type, event: ImportEvent.Type): Applied => {
  const settings =
    event._tag === 'SettingsChanged'
      ? { ...state.settings, [event.format]: event.settings }
      : state.settings
  const next = moved(settings, state.phase, event)
  const stateUnchanged = settings === state.settings && next.state === state.phase
  return {
    state: stateUnchanged ? state : { settings, phase: next.state },
    sideEffects: next.sideEffects,
  }
}

export { apply, initial, Phase }
export type { Applied, Type }
