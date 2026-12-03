/**
 * A machine's event, applied where the import runs that machine: the
 * Planning machine at Planning, and at Reviewing as the read again; the
 * Review machine at Reviewing; the Writing machine at Writing.
 *
 * @remarks
 * The machine's own apply decides what the event does to it. Each apply
 * here decides what follows when the machine finishes or fails. Not
 * taking the event, and continuing, are the same for every machine
 * (`applyMachineOutcome`).
 *
 * @packageDocumentation
 */
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { type Data, Function, Option } from 'effect'

import * as PlanningMachine from '../phases/planning-machine.ts'
import * as ReviewMachine from '../phases/review-machine.ts'
import * as WritingMachine from '../phases/writing-machine.ts'
import type { Event } from './import-event.ts'
import { SideEffect } from './import-side-effect.ts'
import { Phase, type State, type StateAt, type Transition } from './import-state.ts'

/**
 * `state` after a machine's `outcome`.
 *
 * - `Unchanged`: `state` itself, with no side effect.
 * - `Continues`: the import holding the machine's destination
 *   (`continued`), and the machine's side effects as the import's
 *   (`sideEffectWrapper`).
 * - `Finished`, `Failed`: what `finished` or `failed` gives, which each
 *   apply decides.
 */
const applyMachineOutcome = <MachineState, MachineSideEffect, HandedOn, Failure>({
  state,
  outcome,
  continued,
  sideEffectWrapper,
  finished,
  failed,
}: {
  readonly state: State
  readonly outcome: Machine.Outcome<MachineState, MachineSideEffect, HandedOn, Failure>
  readonly continued: (destination: MachineState) => State
  readonly sideEffectWrapper: (wrapped: { readonly sideEffect: MachineSideEffect }) => SideEffect
  readonly finished: (handedOn: HandedOn) => Transition
  readonly failed: (failure: Failure) => Transition
}): Transition =>
  Machine.Outcome.$match(outcome, {
    Unchanged: () => ({ destination: state, sideEffects: [] }),
    Continues: ({ destination, sideEffects }) => ({
      destination: continued(destination),
      sideEffects: sideEffects.map((sideEffect) => sideEffectWrapper({ sideEffect })),
    }),
    Finished: ({ handedOn }) => finished(handedOn),
    Failed: ({ failure }) => failed(failure),
  })

/** The Planning machine's event, the import being at Planning. Finished, its planned batch is under review. Failed, the import is at Failed. */
const applyPlanningEventAtPlanning = ({
  state,
  event: { event: planningEvent },
}: {
  readonly state: StateAt<'Planning'>
  readonly event: Data.TaggedEnum.Value<Event, 'PlanningMachine'>
}): Transition =>
  applyMachineOutcome({
    state,
    outcome: PlanningMachine.apply({ state: state.phase.planning, event: planningEvent }),
    continued: (planning) => ({ ...state, phase: Phase.Planning({ planning }) }),
    sideEffectWrapper: SideEffect.PlanningMachine,
    finished: (plannedBatch) => ({
      destination: {
        ...state,
        phase: Phase.Reviewing({
          review: ReviewMachine.startReviewing(plannedBatch),
          readAgain: Option.none(),
          lastWriteFailure: Option.none(),
        }),
      },
      sideEffects: [],
    }),
    failed: () => ({ destination: { ...state, phase: Phase.Failed() }, sideEffects: [] }),
  })

/**
 * The Planning machine's event, the import being at Reviewing: it goes to
 * the read again under way, if any. Finished, its planned batch is under
 * review, with the reviewer's choices kept. Failed, the review stays as it
 * was.
 */
const applyPlanningEventAtReviewing = ({
  state,
  event: { event: planningEvent },
}: {
  readonly state: StateAt<'Reviewing'>
  readonly event: Data.TaggedEnum.Value<Event, 'PlanningMachine'>
}): Transition =>
  Option.match(state.phase.readAgain, {
    onNone: () => ({ destination: state, sideEffects: [] }),
    onSome: (readAgain) =>
      applyMachineOutcome({
        state,
        outcome: PlanningMachine.apply({ state: readAgain, event: planningEvent }),
        continued: (continuedReadAgain) => ({
          ...state,
          phase: Phase.Reviewing({ ...state.phase, readAgain: Option.some(continuedReadAgain) }),
        }),
        sideEffectWrapper: SideEffect.PlanningMachine,
        finished: (plannedBatch) => ({
          destination: {
            ...state,
            phase: Phase.Reviewing({
              ...state.phase,
              review: ReviewMachine.applyReadAgainFinished({
                state: state.phase.review,
                plannedBatch,
              }),
              readAgain: Option.none(),
            }),
          },
          sideEffects: [],
        }),
        failed: () => ({
          destination: {
            ...state,
            phase: Phase.Reviewing({ ...state.phase, readAgain: Option.none() }),
          },
          sideEffects: [],
        }),
      }),
  })

/**
 * The Review machine's event, the import being at Reviewing. Import asked
 * while a read again is under way changes nothing. Finished, the import is
 * at Writing, the Writing machine started on the resources of the batch
 * ready to write.
 */
const applyReviewEventAtReviewing = ({
  state,
  event: { event: reviewEvent },
}: {
  readonly state: StateAt<'Reviewing'>
  readonly event: Data.TaggedEnum.Value<Event, 'ReviewMachine'>
}): Transition =>
  reviewEvent._tag === 'ImportAsked' && Option.isSome(state.phase.readAgain)
    ? { destination: state, sideEffects: [] }
    : applyMachineOutcome({
        state,
        outcome: ReviewMachine.apply({ state: state.phase.review, event: reviewEvent }),
        continued: (review) => ({ ...state, phase: Phase.Reviewing({ ...state.phase, review }) }),
        sideEffectWrapper: ({ sideEffect }: { readonly sideEffect: never }) =>
          Function.absurd(sideEffect),
        finished: ({ plannedBatch, resources }) => {
          const { destination: writingDestination, sideEffects: writingSideEffects } =
            WritingMachine.startWritingResources(resources)
          return {
            destination: {
              ...state,
              phase: Phase.Writing({ plannedBatch, writing: writingDestination }),
            },
            sideEffects: writingSideEffects.map((sideEffect) =>
              SideEffect.WritingMachine({ sideEffect })
            ),
          }
        },
        failed: (failure: never) => Function.absurd(failure),
      })

/** The Writing machine's event, the import being at Writing. Finished, the import is done. Failed, the planned batch is under review again, with why. */
const applyWritingEventAtWriting = ({
  state,
  event: { event: writingEvent },
}: {
  readonly state: StateAt<'Writing'>
  readonly event: Data.TaggedEnum.Value<Event, 'WritingMachine'>
}): Transition =>
  applyMachineOutcome({
    state,
    outcome: WritingMachine.apply({ state: state.phase.writing, event: writingEvent }),
    continued: (writing) => ({ ...state, phase: Phase.Writing({ ...state.phase, writing }) }),
    sideEffectWrapper: SideEffect.WritingMachine,
    finished: () => ({
      destination: { ...state, phase: Phase.Done({ plannedBatch: state.phase.plannedBatch }) },
      sideEffects: [],
    }),
    failed: (failure) => ({
      destination: {
        ...state,
        phase: Phase.Reviewing({
          review: ReviewMachine.startReviewing(state.phase.plannedBatch),
          readAgain: Option.none(),
          lastWriteFailure: Option.some(failure),
        }),
      },
      sideEffects: [],
    }),
  })

export {
  applyPlanningEventAtPlanning,
  applyPlanningEventAtReviewing,
  applyReviewEventAtReviewing,
  applyWritingEventAtWriting,
}
