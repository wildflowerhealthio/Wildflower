/**
 * The import's own events, each applied at a phase that takes it: files
 * picked, file sets' settings changed, a read again asked, and starting
 * over. The import's apply (`apply.ts`) decides which phases take each.
 * Each that replaces or drops a read or a plan under way aborts it
 * ({@link abortingReadOrPlan}).
 *
 * @packageDocumentation
 */
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, type Data, Match, Option } from 'effect'

import { RequestedSettings } from '../domain/index.ts'
import { PlanningMachine } from '../planning/index.ts'
import { ReviewMachine } from '../review/index.ts'
import type { Event } from './import-event.ts'
import { SideEffect } from './import-side-effect.ts'
import { initial, State, type Transition } from './import-state.ts'

/** Whether a read or a plan may be under way at `state`: at Planning, and at Reviewing while a read again is. */
const isReadingOrPlanning = (state: State): boolean =>
  Match.value(state).pipe(
    Match.tagsExhaustive({
      Picking: () => false,
      Planning: () => true,
      Failed: () => false,
      Reviewing: ({ readAgain }) => Option.isSome(readAgain),
      Writing: () => false,
      Done: () => false,
    })
  )

/**
 * The side effects that abort the read or the plan under way at `state`,
 * for an event that replaces or drops it: `Machine.AbortRunning` when one
 * may be under way, else none. None at Writing: a write runs to its end.
 */
const abortingReadOrPlan = (state: State): readonly Machine.AbortRunning[] =>
  isReadingOrPlanning(state) ? [new Machine.AbortRunning()] : []

/**
 * Files were picked: the import is at Planning, the Planning machine
 * started on the picks, and a read or a plan under way is aborted. With no
 * picks, nothing changes.
 */
const applyFilesPicked = ({
  state,
  event,
}: {
  readonly state: State
  readonly event: Data.TaggedEnum.Value<Event, 'FilesPicked'>
}): Transition => {
  if (!Arr.isNonEmptyReadonlyArray(event.picks)) return { destination: state, sideEffects: [] }
  const { destination: planningDestination, sideEffects: planningSideEffects } =
    PlanningMachine.startReadingFiles(event.picks)
  return {
    destination: State.Planning({ planning: planningDestination }),
    sideEffects: [
      ...abortingReadOrPlan(state),
      ...planningSideEffects.map((sideEffect) => SideEffect.PlanningMachine({ sideEffect })),
    ],
  }
}

/**
 * File sets' settings changed at Writing: they are set, for the review a
 * failed write goes back to. Nothing is read again.
 */
const applySettingsChangedAtWriting = ({
  state,
  event,
}: {
  readonly state: Data.TaggedEnum.Value<State, 'Writing'>
  readonly event: Data.TaggedEnum.Value<Event, 'SettingsChanged'>
}): Transition => ({
  destination: State.Writing({
    ...state,
    requestedSettings: RequestedSettings.withSettingsChanged(state.requestedSettings, event),
  }),
  sideEffects: [],
})

/**
 * A read again was asked at Reviewing: a read again starts under each file
 * set's requested settings (`PlanningMachine.startReadingFilesAgain`). It
 * overtakes a read again under way, which is aborted, and clears the
 * choices not carried over and the last read again's failure.
 */
const applyReadAgainAsked = ({
  state,
}: {
  readonly state: Data.TaggedEnum.Value<State, 'Reviewing'>
}): Transition => {
  const { destination: readAgainDestination, sideEffects: readAgainSideEffects } =
    PlanningMachine.startReadingFilesAgain(state.requestedSettings, state.reviewing.review)
  return {
    destination: State.Reviewing({
      ...state,
      reviewing: ReviewMachine.applyReadAgainStarted({ state: state.reviewing }),
      readAgain: Option.some(readAgainDestination),
      lastReadAgainFailure: Option.none(),
    }),
    sideEffects: [
      ...abortingReadOrPlan(state),
      ...readAgainSideEffects.map((sideEffect) => SideEffect.PlanningMachine({ sideEffect })),
    ],
  }
}

/**
 * File sets' settings changed at Reviewing: they are set. When a file set's
 * settings are then not the ones it was read under, a read again starts
 * under them, as when one is asked ({@link applyReadAgainAsked}). When every
 * file set has the settings it was read under, as when a setting is put
 * back, none starts: a read again under way is dropped and aborted, with
 * the last read again's failure, and the review stays as it is.
 */
const applySettingsChangedAtReviewing = ({
  state,
  event,
}: {
  readonly state: Data.TaggedEnum.Value<State, 'Reviewing'>
  readonly event: Data.TaggedEnum.Value<Event, 'SettingsChanged'>
}): Transition => {
  const requestedSettings = RequestedSettings.withSettingsChanged(state.requestedSettings, event)
  const anySettingsChanged = state.reviewing.review.fileSets.some((fileSet) =>
    RequestedSettings.hasSettingsChanged(requestedSettings, fileSet)
  )
  return anySettingsChanged
    ? applyReadAgainAsked({
        state: State.Reviewing({ ...state, requestedSettings }),
      })
    : {
        destination: State.Reviewing({
          ...state,
          requestedSettings,
          readAgain: Option.none(),
          lastReadAgainFailure: Option.none(),
        }),
        sideEffects: abortingReadOrPlan(state),
      }
}

/**
 * The import started over: it is at Picking, with nothing kept, and a read
 * or a plan under way is aborted. A write under way runs to its end.
 */
const applyStartedOver = ({
  state,
}: {
  readonly state: State
  readonly event: Data.TaggedEnum.Value<Event, 'StartedOver'>
}): Transition => ({ destination: initial, sideEffects: abortingReadOrPlan(state) })

export {
  applyFilesPicked,
  applyReadAgainAsked,
  applySettingsChangedAtReviewing,
  applySettingsChangedAtWriting,
  applyStartedOver,
}
