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
import * as ImportEvent from './import-event.ts'
import * as ImportState from './import-state.ts'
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
const lifeLabsZoneChanged = (timeZone: DateTime.TimeZone.Named = VANCOUVER): ImportEvent.Type =>
  ImportEvent.SettingsChanged({
    format: 'lifelabs-pdf',
    settings: { ...defaultFormatSettings['lifelabs-pdf'], timeZone },
  })

/** `state` after each of `events`, in order, and every side effect they gave. */
const folded = (
  state: ImportState.Type,
  events: readonly ImportEvent.Type[]
): ImportState.Applied =>
  events.reduce<ImportState.Applied>(
    (applied, event) => {
      const next = ImportState.apply(applied.state, event)
      return { state: next.state, sideEffects: [...applied.sideEffects, ...next.sideEffects] }
    },
    { state, sideEffects: [] }
  )

/** `state` after each of `events`, in order. */
const afterEvents = (
  state: ImportState.Type,
  events: readonly ImportEvent.Type[]
): ImportState.Type => folded(state, events).state

/** A new import under the default settings, after `events`. */
const foldOf = (events: readonly ImportEvent.Type[]): ImportState.Type =>
  afterEvents(ImportState.initial(defaultFormatSettings), events)

/** The side effect the Planning machine waits on in `state`: at Planning, or the read again beside a review. */
const planningWaitingOn = ({
  phase,
}: ImportState.Type): Option.Option<PlanningMachine.SideEffect> =>
  ImportState.Phase.$match(phase, {
    Picking: () => Option.none(),
    Planning: ({ planning }) => Option.some(planning.waitingOn),
    Failed: () => Option.none(),
    Reviewing: ({ readingAgain }) => Option.map(readingAgain, ({ waitingOn }) => waitingOn),
    Writing: () => Option.none(),
    Done: () => Option.none(),
  })

/** The write `state` waits on, at Writing. */
const writingWaitingOn = ({ phase }: ImportState.Type): Option.Option<WritingMachine.Write> =>
  phase._tag === 'Writing' ? Option.some(phase.writing.waitingOn) : Option.none()

/** The tag of the side effect `state` waits on, if any. */
const waitingOnTagOf = (state: ImportState.Type): Option.Option<string> =>
  Option.orElse(
    Option.map(planningWaitingOn(state), ({ _tag }) => _tag),
    () => Option.map(writingWaitingOn(state), ({ _tag }) => _tag)
  )

/** `state` after the answer `answer` gives for the side effect the Planning machine waits on; `state` itself when it gives none. */
const answeredBy = (
  state: ImportState.Type,
  answer: (sideEffect: PlanningMachine.SideEffect) => Option.Option<PlanningMachine.Event>
): ImportState.Type =>
  Option.match(Option.flatMap(planningWaitingOn(state), answer), {
    onNone: () => state,
    onSome: (event) => ImportState.apply(state, ImportEvent.Planning({ event })).state,
  })

/** `state` after the read it waits on finished as {@link BATCH} at {@link READ_AT}. */
const readFinished = (state: ImportState.Type): ImportState.Type =>
  answeredBy(state, (sideEffect) =>
    sideEffect._tag === 'Read'
      ? Option.some(
          PlanningMachine.Event.ReadFinished({
            answers: sideEffect,
            batchCopies: BATCH,
            readAt: READ_AT,
          })
        )
      : Option.none()
  )

/** `state` after the read again it waits on finished as {@link BATCH_READ_AGAIN}. */
const readAgainFinished = (state: ImportState.Type): ImportState.Type =>
  answeredBy(state, (sideEffect) =>
    sideEffect._tag === 'ReadAgain'
      ? Option.some(
          PlanningMachine.Event.ReadAgainFinished({
            answers: sideEffect,
            batchCopies: BATCH_READ_AGAIN,
          })
        )
      : Option.none()
  )

/** `state` after the match it waits on finished as `plan`. */
const matchFinished = (state: ImportState.Type, plan: ImportPlan.Type): ImportState.Type =>
  answeredBy(state, (sideEffect) =>
    sideEffect._tag === 'Match'
      ? Option.some(PlanningMachine.Event.MatchFinished({ answers: sideEffect, plan }))
      : Option.none()
  )

/** `state` after the read it waits on was read and planned as `plan`. */
const readAndPlannedAs = (state: ImportState.Type, plan: ImportPlan.Type): ImportState.Type =>
  matchFinished(readFinished(state), plan)

/** `state` after the read again it waits on was read and planned as `plan`. */
const readAgainPlannedAs = (state: ImportState.Type, plan: ImportPlan.Type): ImportState.Type =>
  matchFinished(readAgainFinished(state), plan)

/** An import reviewing `plan` (the sample plan by default), read under the default settings. */
const reviewing = (plan: ImportPlan.Type = samplePlan()): ImportState.Type =>
  readAndPlannedAs(foldOf([ImportEvent.FilesPicked({ picks: PICKS })]), plan)

/** The planned batch `state`'s phase holds; `None` at a phase that holds none. */
const plannedBatchIn = ({ phase }: ImportState.Type): Option.Option<PlannedBatch> =>
  ImportState.Phase.$match(phase, {
    Picking: () => Option.none(),
    Planning: () => Option.none(),
    Failed: () => Option.none(),
    Reviewing: ({ review }) => Option.some(review.plannedBatch),
    Writing: ({ plannedBatch }) => Option.some(plannedBatch),
    Done: ({ plannedBatch }) => Option.some(plannedBatch),
  })

/** Whether `state`'s planned batch was read under its settings as set; `None` at a phase that shows no settings. */
const settingsStatusIn = (state: ImportState.Type): Option.Option<SettingsStatus> => {
  const { phase } = state
  if (phase._tag !== 'Reviewing' && phase._tag !== 'Writing') return Option.none()
  return Option.map(plannedBatchIn(state), ({ settings }) =>
    settingsStatusOf({
      asSet: state.settings,
      readUnder: settings,
      isReadingAgain: phase._tag === 'Reviewing' && Option.isSome(phase.readingAgain),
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
  matchFinished,
  PICKS,
  plannedBatchIn,
  planningWaitingOn,
  readAgainFinished,
  readAgainPlannedAs,
  readAndPlannedAs,
  readFinished,
  reviewing,
  settingsStatusIn,
  waitingOnTagOf,
  writingWaitingOn,
}
