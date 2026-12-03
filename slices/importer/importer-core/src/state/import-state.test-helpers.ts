import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { type DateTime, Option } from 'effect'

import * as PlanningMachine from '../phases/planning-machine.ts'
import type * as WritingMachine from '../phases/writing-machine.ts'
import * as PlacedResource from '../pipeline/3-place/placed-resource.ts'
import { samplePlan } from '../pipeline/plan/import-plan.test-helpers.ts'
import type * as ImportPlan from '../pipeline/plan/import-plan.ts'
import {
  BATCH,
  BATCH_READ_AGAIN,
  READ_AT,
  VANCOUVER,
} from '../pipeline/plan/planned-batch.test-helpers.ts'
import type { PlannedBatch } from '../pipeline/plan/planned-batch.ts'
import { defaultFormatSettings } from '../registry.ts'
import { Event } from './import-event.ts'
import { type Applied, apply, initial, Phase, type State } from './import-state.ts'
import { type SettingsStatus, settingsStatusOf } from './settings-status.ts'

/**
 * Builders for the tests of an import's state: the events that plan a
 * batch, the answers to the side effects the state waits on, and the state
 * after a fold of events. Each answer is built by hand, for the very side
 * effect the state waits on. An answer to a side effect the state does not
 * wait on leaves the state as it is.
 */

/** The tests' one pick. */
const PICKS: readonly PickedFile.NamedBytes[] = [
  { fileName: 'a.har', bytes: new TextEncoder().encode('a.har') },
]

/** A change to the LifeLabs settings: its time zone set to `timeZone`. */
const lifeLabsZoneChanged = (timeZone: DateTime.TimeZone.Named = VANCOUVER): Event =>
  Event.SettingsChanged({
    format: 'lifelabs-pdf',
    settings: { ...defaultFormatSettings['lifelabs-pdf'], timeZone },
  })

/** `state` after each of `events`, in order, and every side effect they gave. */
const folded = (state: State, events: readonly Event[]): Applied =>
  events.reduce<Applied>(
    (applied, event) => {
      const next = apply(applied.state, event)
      return { state: next.state, sideEffects: [...applied.sideEffects, ...next.sideEffects] }
    },
    { state, sideEffects: [] }
  )

/** `state` after each of `events`, in order. */
const afterEvents = (state: State, events: readonly Event[]): State => folded(state, events).state

/** A new import under the default settings, after `events`. */
const foldOf = (events: readonly Event[]): State =>
  afterEvents(initial(defaultFormatSettings), events)

/** The side effect the Planning machine waits on in `state`: at Planning, or the read again beside a review. */
const planningWaitingOn = ({ phase }: State): Option.Option<PlanningMachine.SideEffect> =>
  Phase.$match(phase, {
    Picking: () => Option.none(),
    Planning: ({ planning }) => Option.some(planning.waitingOn),
    Failed: () => Option.none(),
    Reviewing: ({ readAgain }) => Option.map(readAgain, ({ waitingOn }) => waitingOn),
    Writing: () => Option.none(),
    Done: () => Option.none(),
  })

/** The write `state` waits on, at Writing. */
const writingWaitingOn = ({ phase }: State): Option.Option<WritingMachine.WriteResources> =>
  phase._tag === 'Writing' ? Option.some(phase.writing.waitingOn) : Option.none()

/** The tag of the side effect `state` waits on, if any. */
const waitingOnTagOf = (state: State): Option.Option<string> =>
  Option.orElse(
    Option.map(planningWaitingOn(state), ({ _tag }) => _tag),
    () => Option.map(writingWaitingOn(state), ({ _tag }) => _tag)
  )

/** `state` after the answer `answer` gives for the side effect the Planning machine waits on; `state` itself when it gives none. */
const answeredBy = (
  state: State,
  answer: (sideEffect: PlanningMachine.SideEffect) => Option.Option<PlanningMachine.Event>
): State =>
  Option.match(Option.flatMap(planningWaitingOn(state), answer), {
    onNone: () => state,
    onSome: (event) => apply(state, Event.PlanningMachine({ event })).state,
  })

/** `state` once the files it waits on are read as {@link BATCH}, under the read's settings, at {@link READ_AT}. */
const filesWereRead = (state: State): State =>
  answeredBy(state, (sideEffect) =>
    sideEffect._tag === 'ReadFiles'
      ? Option.some(
          PlanningMachine.Event.FilesWereRead({
            answers: sideEffect,
            batch: { batchCopies: BATCH, settings: sideEffect.settings, readAt: READ_AT },
          })
        )
      : Option.none()
  )

/** `state` once the files it waits on are read again as {@link BATCH_READ_AGAIN}, under the read again's settings, the batch keeping the instant it was first read. */
const filesWereReadAgain = (state: State): State =>
  answeredBy(state, (sideEffect) =>
    sideEffect._tag === 'ReadFilesAgain'
      ? Option.some(
          PlanningMachine.Event.FilesWereReadAgain({
            answers: sideEffect,
            batch: {
              batchCopies: BATCH_READ_AGAIN,
              settings: sideEffect.settings,
              readAt: sideEffect.batch.readAt,
            },
          })
        )
      : Option.none()
  )

/** `state` once the batch it waits on is planned as `plan`. */
const batchWasPlanned = (state: State, plan: ImportPlan.Type): State =>
  answeredBy(state, (sideEffect) =>
    sideEffect._tag === 'PlanBatch'
      ? Option.some(PlanningMachine.Event.BatchWasPlanned({ answers: sideEffect, plan }))
      : Option.none()
  )

/** `state` after the read it waits on was read and planned as `plan`. */
const readAndPlannedAs = (state: State, plan: ImportPlan.Type): State =>
  batchWasPlanned(filesWereRead(state), plan)

/** `state` after the read again it waits on was read and planned as `plan`. */
const readAgainPlannedAs = (state: State, plan: ImportPlan.Type): State =>
  batchWasPlanned(filesWereReadAgain(state), plan)

/** An import reviewing `plan` (the sample plan by default), read under the default settings. */
const reviewing = (plan: ImportPlan.Type = samplePlan()): State =>
  readAndPlannedAs(foldOf([Event.FilesPicked({ picks: PICKS })]), plan)

/** The planned batch `state`'s phase holds; `None` at a phase that holds none. */
const plannedBatchIn = ({ phase }: State): Option.Option<PlannedBatch> =>
  Phase.$match(phase, {
    Picking: () => Option.none(),
    Planning: () => Option.none(),
    Failed: () => Option.none(),
    Reviewing: ({ review }) => Option.some(review.plannedBatch),
    Writing: ({ plannedBatch }) => Option.some(plannedBatch),
    Done: ({ plannedBatch }) => Option.some(plannedBatch),
  })

/** Whether `state`'s planned batch was read under its settings as set; `None` at a phase that shows no settings. */
const settingsStatusIn = (state: State): Option.Option<SettingsStatus> => {
  const { phase } = state
  if (phase._tag !== 'Reviewing' && phase._tag !== 'Writing') return Option.none()
  return Option.map(plannedBatchIn(state), ({ settings }) =>
    settingsStatusOf({
      asSet: state.settings,
      readUnder: settings,
      isReadingAgain: phase._tag === 'Reviewing' && Option.isSome(phase.readAgain),
    })
  )
}

/** The key of `copy`'s record. */
const keyOf = PlacedResource.recordKeyOf

export {
  afterEvents,
  folded,
  foldOf,
  keyOf,
  lifeLabsZoneChanged,
  batchWasPlanned,
  PICKS,
  plannedBatchIn,
  planningWaitingOn,
  filesWereReadAgain,
  readAgainPlannedAs,
  readAndPlannedAs,
  filesWereRead,
  reviewing,
  settingsStatusIn,
  waitingOnTagOf,
  writingWaitingOn,
}
