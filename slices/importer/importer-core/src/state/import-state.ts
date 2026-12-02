/**
 * An import's state: every format's settings beside the phase the import
 * is at, changed only by events through one pure function ({@link apply}).
 *
 * @remarks
 * The import is the one place that knows more than one phase. It holds
 * what is between and beyond them: the picks, the settings, starting
 * over, the read again beside a review, and the last write's failure. A
 * phase machine's own events go to its own apply. What it hands on, or why
 * it failed, decides the phase that follows.
 *
 * Read top to bottom. First, what a phase machine gives becomes the
 * import's (`wrap…`). Next, each phase machine's event is applied where
 * the import is (`apply…EventAt…`). Last, `applyEventAtPhase` takes any
 * event. It applies the import's own events itself, and sends a phase
 * machine's event to the apply for where the import is.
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
type PhaseApplied = Machine.Applied<Phase, ImportSideEffect.Type>

/** A new import, choosing files, with every format's settings `settings`. */
const initial = (settings: FormatSettings): Type => ({ settings, phase: Phase.Picking() })

/** `phase`, with no side effect to run. */
const withNoSideEffects = (phase: Phase): PhaseApplied => ({ state: phase, sideEffects: [] })

/** `plannedBatch` under review, with nothing read again, and the last write's failure `lastWriteFailure`. */
const startReviewing = (
  plannedBatch: PlannedBatch,
  lastWriteFailure: Option.Option<WriteFailure.Type>
): Phase =>
  Phase.Reviewing({
    review: ReviewPhase.start(plannedBatch),
    readingAgain: Option.none(),
    lastWriteFailure,
  })

// What a phase machine gives becomes the import's. Each wrap is used when
// the machine starts and when it continues.

/** What Planning gave, as the import's at Planning: its state as the phase, its side effects as the import's. */
const wrapPlanningAppliedAtPlanning = ({
  state,
  sideEffects,
}: Machine.Applied<PlanningPhase.State, PlanningPhase.SideEffect>): PhaseApplied => ({
  state: Phase.Planning({ planning: state }),
  sideEffects: sideEffects.map((sideEffect) => ImportSideEffect.Planning({ sideEffect })),
})

/** What Planning gave, as the import's at Reviewing: its state as the read again beside `phase`'s review, its side effects as the import's. */
const wrapPlanningAppliedAtReviewing = (
  phase: Reviewing,
  { state, sideEffects }: Machine.Applied<PlanningPhase.State, PlanningPhase.SideEffect>
): PhaseApplied => ({
  state: Phase.Reviewing({ ...phase, readingAgain: Option.some(state) }),
  sideEffects: sideEffects.map((sideEffect) => ImportSideEffect.Planning({ sideEffect })),
})

/** What Writing gave, as the import's at Writing `plannedBatch`: its state beside the batch, its side effects as the import's. */
const wrapWritingAppliedAtWriting = (
  plannedBatch: PlannedBatch,
  { state, sideEffects }: Machine.Applied<WritingPhase.State, WritingPhase.SideEffect>
): PhaseApplied => ({
  state: Phase.Writing({ plannedBatch, writing: state }),
  sideEffects: sideEffects.map((sideEffect) => ImportSideEffect.Writing({ sideEffect })),
})

// A phase machine's event is applied where the import is. Each apply says
// what follows when the machine finishes or fails.

/** Planning's `event`, the import being at Planning. Finished, its planned batch is under review. Failed, the import is at Failed. */
const applyPlanningEventAtPlanning = (phase: Planning, event: PlanningPhase.Event): PhaseApplied =>
  Machine.Outcome.$match(PlanningPhase.apply(phase.planning, event), {
    Unchanged: () => withNoSideEffects(phase),
    Continues: wrapPlanningAppliedAtPlanning,
    Finished: ({ handedOn }) => withNoSideEffects(startReviewing(handedOn, Option.none())),
    Failed: () => withNoSideEffects(Phase.Failed()),
  })

/**
 * Planning's `event`, the import being at Reviewing: it goes to the read
 * again under way, if any. Finished, its planned batch is under review,
 * with the reviewer's choices kept. Failed, the review stays as it was.
 */
const applyPlanningEventAtReviewing = (
  phase: Reviewing,
  event: PlanningPhase.Event
): PhaseApplied =>
  Option.match(phase.readingAgain, {
    onNone: () => withNoSideEffects(phase),
    onSome: (readingAgain) =>
      Machine.Outcome.$match(PlanningPhase.apply(readingAgain, event), {
        Unchanged: () => withNoSideEffects(phase),
        Continues: (applied) => wrapPlanningAppliedAtReviewing(phase, applied),
        Finished: ({ handedOn }) =>
          withNoSideEffects(
            Phase.Reviewing({
              ...phase,
              review: ReviewPhase.readAgainFinished(phase.review, handedOn),
              readingAgain: Option.none(),
            })
          ),
        Failed: () => withNoSideEffects(Phase.Reviewing({ ...phase, readingAgain: Option.none() })),
      }),
  })

/**
 * Review's `event`, the import being at Reviewing. Import asked while a
 * read again is under way changes nothing. Finished, Writing starts on the
 * resources of the batch ready to write.
 */
const applyReviewEventAtReviewing = (phase: Reviewing, event: ReviewPhase.Event): PhaseApplied =>
  event._tag === 'ImportAsked' && Option.isSome(phase.readingAgain)
    ? withNoSideEffects(phase)
    : Machine.Outcome.$match(ReviewPhase.apply(phase.review, event), {
        Unchanged: () => withNoSideEffects(phase),
        Continues: ({ state }) => withNoSideEffects(Phase.Reviewing({ ...phase, review: state })),
        Finished: ({ handedOn: { plannedBatch, resources } }) =>
          wrapWritingAppliedAtWriting(plannedBatch, WritingPhase.start(resources)),
        Failed: ({ failure }) => Function.absurd(failure),
      })

/** Writing's `event`, the import being at Writing. Finished, the import is done. Failed, the planned batch is under review again, with why. */
const applyWritingEventAtWriting = (phase: Writing, event: WritingPhase.Event): PhaseApplied =>
  Machine.Outcome.$match(WritingPhase.apply(phase.writing, event), {
    Unchanged: () => withNoSideEffects(phase),
    Continues: (applied) => wrapWritingAppliedAtWriting(phase.plannedBatch, applied),
    Finished: () => withNoSideEffects(Phase.Done({ plannedBatch: phase.plannedBatch })),
    Failed: ({ failure }) =>
      withNoSideEffects(startReviewing(phase.plannedBatch, Option.some(failure))),
  })

/**
 * A read again started at `phase` under `settings` (`PlanningPhase.again`).
 * It overtakes a read again under way, and clears the choices not kept.
 */
const startReadAgain = (settings: FormatSettings, phase: Reviewing): PhaseApplied =>
  wrapPlanningAppliedAtReviewing(
    Phase.Reviewing({ ...phase, review: ReviewPhase.readAgainStarted(phase.review) }),
    PlanningPhase.again(settings, phase.review.plannedBatch)
  )

/**
 * `event` applied at `phase`, every format's settings being `settings`.
 *
 * - `FilesPicked` with picks, at any phase: Planning starts. With no picks, nothing.
 * - `StartedOver`: at any phase but Picking, Picking.
 * - `SettingsChanged` or `ReadAgainAsked` at Reviewing: a read again starts.
 * - Planning's event: at Planning, to Planning. At Reviewing, to the read again.
 * - Review's event: at Reviewing, to Review.
 * - Writing's event: at Writing, to Writing.
 *
 * Any other event changes nothing.
 */
const applyEventAtPhase = (
  settings: FormatSettings,
  phase: Phase,
  event: ImportEvent.Type
): PhaseApplied =>
  Match.value(event).pipe(
    Match.tag('FilesPicked', ({ picks }) =>
      Arr.isNonEmptyReadonlyArray(picks)
        ? wrapPlanningAppliedAtPlanning(PlanningPhase.fromPicks(settings, picks))
        : withNoSideEffects(phase)
    ),
    Match.tag('StartedOver', () =>
      withNoSideEffects(phase._tag === 'Picking' ? phase : Phase.Picking())
    ),
    Match.tag('SettingsChanged', 'ReadAgainAsked', () =>
      phase._tag === 'Reviewing' ? startReadAgain(settings, phase) : withNoSideEffects(phase)
    ),
    Match.tag('Planning', ({ event: planningEvent }) =>
      Match.value(phase).pipe(
        Match.tag('Planning', (planning) => applyPlanningEventAtPlanning(planning, planningEvent)),
        Match.tag('Reviewing', (reviewing) =>
          applyPlanningEventAtReviewing(reviewing, planningEvent)
        ),
        Match.orElse(() => withNoSideEffects(phase))
      )
    ),
    Match.tag('Review', ({ event: reviewEvent }) =>
      phase._tag === 'Reviewing'
        ? applyReviewEventAtReviewing(phase, reviewEvent)
        : withNoSideEffects(phase)
    ),
    Match.tag('Writing', ({ event: writingEvent }) =>
      phase._tag === 'Writing'
        ? applyWritingEventAtWriting(phase, writingEvent)
        : withNoSideEffects(phase)
    ),
    Match.exhaustive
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
  const next = applyEventAtPhase(settings, state.phase, event)
  const stateUnchanged = settings === state.settings && next.state === state.phase
  return {
    state: stateUnchanged ? state : { settings, phase: next.state },
    sideEffects: next.sideEffects,
  }
}

export { apply, initial, Phase }
export type { Applied, Type }
