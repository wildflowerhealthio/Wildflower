/**
 * The import's apply: the one function an event changes an import
 * through. It routes each event, at the phases it acts at, to its apply:
 * the import's own events to `apply-import-event.ts`, a machine's to
 * `apply-machine-event.ts`. At every other phase the event changes
 * nothing.
 *
 * @packageDocumentation
 */
import { Match } from 'effect'

import {
  applyFilesPicked,
  applyReadAgainAsked,
  applySettingsChangedAtReviewing,
  applySettingsChangedAtWriting,
  applyStartedOver,
} from './apply-import-event.ts'
import {
  applyPlanningEventAtPlanning,
  applyPlanningEventAtReviewing,
  applyReviewEventAtReviewing,
  applyWritingEventAtWriting,
} from './apply-machine-event.ts'
import { Event } from './import-event.ts'
import type { State, Transition } from './import-state.ts'

/**
 * `state` after `event`, and the side effects to run. `state` itself and
 * none when the event changes nothing.
 *
 * @remarks
 * Every phase takes `FilesPicked`, and every phase but Picking
 * `StartedOver`. A `SettingsChanged` sets its file sets' settings at the
 * phases that hold file sets' settings, Reviewing and Writing; at
 * Reviewing it starts a read again, as `ReadAgainAsked` does. A
 * machine's event goes to that machine where the import runs it: the
 * Planning machine at Planning, and at Reviewing as the read again. Any
 * other event changes nothing.
 */
// oxlint-disable no-shadow -- each match case's `state` and `event` are the outer ones, narrowed
const apply = ({ state, event }: { readonly state: State; readonly event: Event }): Transition => {
  const unchanged = (): Transition => ({ destination: state, sideEffects: [] })
  return Event.$match(event, {
    FilesPicked: (event) => applyFilesPicked({ state, event }),
    SettingsChanged: (event) =>
      Match.value(state).pipe(
        Match.tag('Reviewing', (state) => applySettingsChangedAtReviewing({ state, event })),
        Match.tag('Writing', (state) => applySettingsChangedAtWriting({ state, event })),
        Match.orElse(unchanged)
      ),
    ReadAgainAsked: () =>
      Match.value(state).pipe(
        Match.tag('Reviewing', (state) => applyReadAgainAsked({ state })),
        Match.orElse(unchanged)
      ),
    StartedOver: (event) =>
      Match.value(state).pipe(
        Match.tag('Picking', unchanged),
        Match.orElse((state) => applyStartedOver({ state, event }))
      ),
    PlanningMachine: (event) =>
      Match.value(state).pipe(
        Match.tag('Planning', (state) => applyPlanningEventAtPlanning({ state, event })),
        Match.tag('Reviewing', (state) => applyPlanningEventAtReviewing({ state, event })),
        Match.orElse(unchanged)
      ),
    ReviewMachine: (event) =>
      Match.value(state).pipe(
        Match.tag('Reviewing', (state) => applyReviewEventAtReviewing({ state, event })),
        Match.orElse(unchanged)
      ),
    WritingMachine: (event) =>
      Match.value(state).pipe(
        Match.tag('Writing', (state) => applyWritingEventAtWriting({ state, event })),
        Match.orElse(unchanged)
      ),
  })
}
// oxlint-enable no-shadow

export { apply }
