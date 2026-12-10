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

import { RequestedSettings } from '../domain/index.ts'
import { PlanningMachine } from '../planning/index.ts'
import { ReviewMachine } from '../review/index.ts'
import { WritingMachine } from '../writing/index.ts'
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
          reviewing: ReviewMachine.startReviewing(plannedBatch),
          requestedSettings: RequestedSettings.empty,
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
              reviewing: ReviewMachine.applyReadAgainFinished({
                state: state.phase.reviewing,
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
 * The Review machine's event, the import being at Reviewing. Write asked
 * while a read again is under way changes nothing. Finished, the import is
 * at Writing with the review handed on, the Writing machine started on
 * the resources of its write.
 */
const applyReviewEventAtReviewing = ({
  state,
  event: { event: reviewEvent },
}: {
  readonly state: StateAt<'Reviewing'>
  readonly event: Data.TaggedEnum.Value<Event, 'ReviewMachine'>
}): Transition =>
  reviewEvent._tag === 'WriteAsked' && Option.isSome(state.phase.readAgain)
    ? { destination: state, sideEffects: [] }
    : applyMachineOutcome({
        state,
        outcome: ReviewMachine.apply({ state: state.phase.reviewing, event: reviewEvent }),
        destinationWhenContinues: (reviewing) => ({
          ...state,
          phase: Phase.Reviewing({ ...state.phase, reviewing }),
        }),
        sideEffectWrapper: ({ sideEffect }: { readonly sideEffect: never }) =>
          Function.absurd(sideEffect),
        transitionWhenFinished: ({ review, resources }) => {
          const { destination: writingDestination, sideEffects: writingSideEffects } =
            WritingMachine.startWritingResources(resources)
          return {
            destination: {
              ...state,
              phase: Phase.Writing({
                review,
                writing: writingDestination,
                requestedSettings: state.phase.requestedSettings,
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

/** The Writing machine's event, the import being at Writing. Finished, the import is done. Failed, the review the write was handed on from is under review again, as it was, with why, and with each file set's requested settings and the last read again's failure as they were. */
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
      destination: { ...state, phase: Phase.Done({ review: state.phase.review }) },
      sideEffects: [],
    }),
    transitionWhenFailed: (failure) => ({
      destination: {
        ...state,
        phase: Phase.Reviewing({
          reviewing: ReviewMachine.resumeReviewing(state.phase.review),
          requestedSettings: state.phase.requestedSettings,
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
