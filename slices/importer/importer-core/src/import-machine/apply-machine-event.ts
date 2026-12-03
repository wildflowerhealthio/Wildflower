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

import * as PlanningMachine from '../planning/planning-machine.ts'
import * as ReviewMachine from '../review/review-machine.ts'
import * as WritingMachine from '../writing/writing-machine.ts'
import type { Event } from './import-event.ts'
import { SideEffect } from './import-side-effect.ts'
import { Phase, type State, type StateAt, type Transition } from './import-state.ts'

/**
 * `state` after a machine's `outcome`.
 *
 * - `Unchanged`: `state` itself, with no side effect.
 * - `Continues`: a transition built here. Its destination is the import
 *   holding the machine's (`destinationWhenContinues`), and its side
 *   effects are the machine's as the import's (`sideEffectWrapper`).
 * - `Finished`, `Failed`: the whole transition that
 *   `transitionWhenFinished` or `transitionWhenFailed` gives, which each
 *   apply decides.
 */
const applyMachineOutcome = <MachineState, MachineSideEffect, HandedOn, Failure>({
  state,
  outcome,
  destinationWhenContinues,
  sideEffectWrapper,
  transitionWhenFinished,
  transitionWhenFailed,
}: {
  readonly state: State
  readonly outcome: Machine.Outcome<MachineState, MachineSideEffect, HandedOn, Failure>
  readonly destinationWhenContinues: (machineDestination: MachineState) => State
  readonly sideEffectWrapper: (wrapped: { readonly sideEffect: MachineSideEffect }) => SideEffect
  readonly transitionWhenFinished: (handedOn: HandedOn) => Transition
  readonly transitionWhenFailed: (failure: Failure) => Transition
}): Transition =>
  Machine.Outcome.$match(outcome, {
    Unchanged: () => ({ destination: state, sideEffects: [] }),
    Continues: ({ destination: machineDestination, sideEffects: machineSideEffects }) => ({
      destination: destinationWhenContinues(machineDestination),
      sideEffects: machineSideEffects.map((sideEffect) => sideEffectWrapper({ sideEffect })),
    }),
    Finished: ({ handedOn }) => transitionWhenFinished(handedOn),
    Failed: ({ failure }) => transitionWhenFailed(failure),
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
    destinationWhenContinues: (planning) => ({ ...state, phase: Phase.Planning({ planning }) }),
    sideEffectWrapper: SideEffect.PlanningMachine,
    transitionWhenFinished: (plannedBatch) => ({
      destination: {
        ...state,
        phase: Phase.Reviewing({
          review: ReviewMachine.startReviewing(plannedBatch),
          readAgain: Option.none(),
          lastReadAgainFailure: Option.none(),
          lastWriteFailure: Option.none(),
        }),
      },
      sideEffects: [],
    }),
    transitionWhenFailed: () => ({
      destination: { ...state, phase: Phase.Failed() },
      sideEffects: [],
    }),
  })

/**
 * The Planning machine's event, the import being at Reviewing: it goes to
 * the read again under way, if any. Finished, its planned batch is under
 * review, with the reviewer's choices kept. Failed, the review stays as it
 * was, and the import holds the side effect that failed.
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
        destinationWhenContinues: (continuedReadAgain) => ({
          ...state,
          phase: Phase.Reviewing({ ...state.phase, readAgain: Option.some(continuedReadAgain) }),
        }),
        sideEffectWrapper: SideEffect.PlanningMachine,
        transitionWhenFinished: (plannedBatch) => ({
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
        transitionWhenFailed: (failedSideEffect) => ({
          destination: {
            ...state,
            phase: Phase.Reviewing({
              ...state.phase,
              readAgain: Option.none(),
              lastReadAgainFailure: Option.some(failedSideEffect),
            }),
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
        destinationWhenContinues: (review) => ({
          ...state,
          phase: Phase.Reviewing({ ...state.phase, review }),
        }),
        sideEffectWrapper: ({ sideEffect }: { readonly sideEffect: never }) =>
          Function.absurd(sideEffect),
        transitionWhenFinished: ({ plannedBatch, resources }) => {
          const { destination: writingDestination, sideEffects: writingSideEffects } =
            WritingMachine.startWritingResources(resources)
          return {
            destination: {
              ...state,
              phase: Phase.Writing({
                plannedBatch,
                writing: writingDestination,
                lastReadAgainFailure: state.phase.lastReadAgainFailure,
              }),
            },
            sideEffects: writingSideEffects.map((sideEffect) =>
              SideEffect.WritingMachine({ sideEffect })
            ),
          }
        },
        transitionWhenFailed: (failure: never) => Function.absurd(failure),
      })

/** The Writing machine's event, the import being at Writing. Finished, the import is done. Failed, the planned batch is under review again, with why, and with the last read again's failure as it was. */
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
    destinationWhenContinues: (writing) => ({
      ...state,
      phase: Phase.Writing({ ...state.phase, writing }),
    }),
    sideEffectWrapper: SideEffect.WritingMachine,
    transitionWhenFinished: () => ({
      destination: { ...state, phase: Phase.Done({ plannedBatch: state.phase.plannedBatch }) },
      sideEffects: [],
    }),
    transitionWhenFailed: (failure) => ({
      destination: {
        ...state,
        phase: Phase.Reviewing({
          review: ReviewMachine.startReviewing(state.phase.plannedBatch),
          readAgain: Option.none(),
          lastReadAgainFailure: state.phase.lastReadAgainFailure,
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
