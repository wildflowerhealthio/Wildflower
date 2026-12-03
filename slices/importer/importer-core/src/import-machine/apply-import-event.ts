/**
 * The import's own events, each applied at a phase that takes it: files
 * picked, a format's settings changed, a read again asked, and starting
 * over. The import's apply (`apply.ts`) decides which phases take each.
 *
 * @packageDocumentation
 */
import { Array as Arr, type Data, Option } from 'effect'

import type { FormatSettings } from '../formats/registry.ts'
import * as PlanningMachine from '../planning/planning-machine.ts'
import * as ReviewMachine from '../review/review-machine.ts'
import type { Event } from './import-event.ts'
import { SideEffect } from './import-side-effect.ts'
import { Phase, type State, type StateAt, type Transition } from './import-state.ts'

/**
 * `state` with the settings of the event's `format` set to its
 * `formatSettings`. Every other format's settings stay, and so does the
 * phase.
 *
 * @example
 * The LifeLabs time zone was set to Vancouver. `settings['lifelabs-pdf']`
 * is the event's `formatSettings`. `settings.har` and `settings.dicom` are
 * `state`'s.
 */
const withSettingsChanged = <S extends State>(
  state: S,
  { format, formatSettings }: Data.TaggedEnum.Value<Event, 'SettingsChanged'>
): S => {
  const settings: FormatSettings = { ...state.settings, [format]: formatSettings }
  return { ...state, settings }
}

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
    PlanningMachine.startReadingFiles(state.settings, event.picks)
  return {
    destination: { ...state, phase: Phase.Planning({ planning: planningDestination }) },
    sideEffects: planningSideEffects.map((sideEffect) =>
      SideEffect.PlanningMachine({ sideEffect })
    ),
  }
}

/** A format's settings changed: they are set. Nothing is read again. */
const applySettingsChanged = ({
  state,
  event,
}: {
  readonly state: State
  readonly event: Data.TaggedEnum.Value<Event, 'SettingsChanged'>
}): Transition => ({ destination: withSettingsChanged(state, event), sideEffects: [] })

/**
 * A read again was asked at Reviewing: a read again starts under the
 * settings as set (`PlanningMachine.startReadingFilesAgain`). It overtakes
 * a read again under way, and clears the choices not kept and the last
 * read again's failure.
 */
const applyReadAgainAsked = ({ state }: { readonly state: StateAt<'Reviewing'> }): Transition => {
  const { destination: readAgainDestination, sideEffects: readAgainSideEffects } =
    PlanningMachine.startReadingFilesAgain(state.settings, state.phase.review.plannedBatch)
  return {
    destination: {
      ...state,
      phase: Phase.Reviewing({
        ...state.phase,
        review: ReviewMachine.applyReadAgainStarted({ state: state.phase.review }),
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
 * A format's settings changed at Reviewing: they are set, then a read
 * again starts under them, as when one is asked
 * ({@link applyReadAgainAsked}).
 */
const applySettingsChangedAtReviewing = ({
  state,
  event,
}: {
  readonly state: StateAt<'Reviewing'>
  readonly event: Data.TaggedEnum.Value<Event, 'SettingsChanged'>
}): Transition => applyReadAgainAsked({ state: withSettingsChanged(state, event) })

/** The import started over: it is at Picking. Only the settings stay. */
const applyStartedOver = ({
  state,
}: {
  readonly state: State
  readonly event: Data.TaggedEnum.Value<Event, 'StartedOver'>
}): Transition => ({ destination: { ...state, phase: Phase.Picking() }, sideEffects: [] })

export {
  applyFilesPicked,
  applyReadAgainAsked,
  applySettingsChanged,
  applySettingsChangedAtReviewing,
  applyStartedOver,
}
