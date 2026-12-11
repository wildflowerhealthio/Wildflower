/**
 * The import's own events, each applied at a phase that takes it: files
 * picked, file sets' settings changed, a read again asked, and starting
 * over. The import's apply (`apply.ts`) decides which phases take each.
 *
 * @packageDocumentation
 */
import { Array as Arr, type Data, Option } from 'effect'

import { RequestedSettings } from '../domain/index.ts'
import { PlanningMachine } from '../planning/index.ts'
import { ReviewMachine } from '../review/index.ts'
import type { Event } from './import-event.ts'
import { SideEffect } from './import-side-effect.ts'
import { initial, Phase, type State, type StateAt, type Transition } from './import-state.ts'

/** Files were picked: the import is at Planning, the Planning machine started on the picks. With no picks, nothing changes. */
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
    destination: { ...state, phase: Phase.Planning({ planning: planningDestination }) },
    sideEffects: planningSideEffects.map((sideEffect) =>
      SideEffect.PlanningMachine({ sideEffect })
    ),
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
  readonly state: StateAt<'Writing'>
  readonly event: Data.TaggedEnum.Value<Event, 'SettingsChanged'>
}): Transition => ({
  destination: {
    ...state,
    phase: Phase.Writing({
      ...state.phase,
      requestedSettings: RequestedSettings.withSettingsChanged(
        state.phase.requestedSettings,
        event
      ),
    }),
  },
  sideEffects: [],
})

/**
 * A read again was asked at Reviewing: a read again starts under each file
 * set's requested settings (`PlanningMachine.startReadingFilesAgain`). It
 * overtakes a read again under way, and clears the choices not kept and the
 * last read again's failure.
 */
const applyReadAgainAsked = ({ state }: { readonly state: StateAt<'Reviewing'> }): Transition => {
  const { destination: readAgainDestination, sideEffects: readAgainSideEffects } =
    PlanningMachine.startReadingFilesAgain(
      state.phase.requestedSettings,
      state.phase.reviewing.review
    )
  return {
    destination: {
      ...state,
      phase: Phase.Reviewing({
        ...state.phase,
        reviewing: ReviewMachine.applyReadAgainStarted({ state: state.phase.reviewing }),
        readAgain: Option.some(readAgainDestination),
        lastReadAgainFailure: Option.none(),
      }),
    },
    sideEffects: readAgainSideEffects.map((sideEffect) =>
      SideEffect.PlanningMachine({ sideEffect })
    ),
  }
}

/**
 * File sets' settings changed at Reviewing: they are set. When a file set's
 * settings are then not the ones it was read under, a read again starts
 * under them, as when one is asked ({@link applyReadAgainAsked}). When every
 * file set has the settings it was read under, as when a setting is put
 * back, none starts: a read again under way is dropped, with the last read
 * again's failure, and the review stays as it is.
 */
const applySettingsChangedAtReviewing = ({
  state,
  event,
}: {
  readonly state: StateAt<'Reviewing'>
  readonly event: Data.TaggedEnum.Value<Event, 'SettingsChanged'>
}): Transition => {
  const requestedSettings = RequestedSettings.withSettingsChanged(
    state.phase.requestedSettings,
    event
  )
  const anySettingsChanged = state.phase.reviewing.review.fileSets.some((fileSet) =>
    RequestedSettings.hasSettingsChanged(requestedSettings, fileSet)
  )
  return anySettingsChanged
    ? applyReadAgainAsked({
        state: { ...state, phase: Phase.Reviewing({ ...state.phase, requestedSettings }) },
      })
    : {
        destination: {
          ...state,
          phase: Phase.Reviewing({
            ...state.phase,
            requestedSettings,
            readAgain: Option.none(),
            lastReadAgainFailure: Option.none(),
          }),
        },
        sideEffects: [],
      }
}

/** The import started over: it is at Picking, with nothing kept. */
const applyStartedOver = (_: {
  readonly state: State
  readonly event: Data.TaggedEnum.Value<Event, 'StartedOver'>
}): Transition => ({ destination: initial, sideEffects: [] })

export {
  applyFilesPicked,
  applyReadAgainAsked,
  applySettingsChangedAtReviewing,
  applySettingsChangedAtWriting,
  applyStartedOver,
}
