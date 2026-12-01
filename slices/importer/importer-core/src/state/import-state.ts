/**
 * An import's state: a plain value, changed only by events through one
 * pure reducer ({@link apply}).
 *
 * @remarks
 * The state holds the inputs of a review: the batch as read, the settings
 * it was read under, when it was read, and the plan. It holds no review:
 * `reviewOf` builds one from the plan under review. The state asks for
 * asynchronous work ({@link pendingWorkOf}) and never starts it. `runWork`
 * runs the work and gives back the event that reports it.
 *
 * @packageDocumentation
 */
import { Option } from 'effect'

import type { FormatSettings } from '../registry.ts'
import { applyToPhase } from './apply-to-phase.ts'
import type * as ImportEvent from './import-event.ts'
import { Phase } from './phase.ts'
import type * as Work from './work.ts'

/** An import's state. */
interface Type {
  /** Every format's settings, as last set: what the next read runs under. */
  readonly settings: FormatSettings
  /** How many events have changed the state. */
  readonly generation: number
  readonly phase: Phase
}

/** A new import, choosing files, with every format's settings `settings`. */
const initial = (settings: FormatSettings): Type => ({
  settings,
  generation: 0,
  phase: Phase.ChoosingFiles(),
})

/**
 * `state` after `event`, or `state` itself when the event changes nothing.
 *
 * @remarks
 * A `SettingsChanged` sets one format's settings. The event moves the
 * phase on (`applyToPhase`). Each event that changes the state adds one to
 * the generation. Work the event starts is started under the new
 * generation. A report of work is taken only while the phase awaits that
 * work under the report's generation. So a report of work a later event
 * overtook changes nothing.
 */
const apply = (state: Type, event: ImportEvent.Type): Type => {
  const settings =
    event._tag === 'SettingsChanged'
      ? { ...state.settings, [event.format]: event.settings }
      : state.settings
  const generation = state.generation + 1
  const phase = applyToPhase(state.phase, event, { settings, generation })
  if (settings === state.settings && phase === state.phase) return state
  return { settings, generation, phase }
}

/**
 * The work the state asks for, under the generation it is started under;
 * `None` when it awaits none.
 *
 * @remarks
 * The work is the same object for as long as the state awaits it, whatever
 * else changes. So the effect that runs it can depend on it alone.
 */
const pendingWorkOf = ({ phase }: Type): Option.Option<Work.Type> =>
  Phase.$match(phase, {
    ChoosingFiles: () => Option.none(),
    Reading: ({ work }) => Option.some(work),
    ReadFailed: () => Option.none(),
    Reviewing: ({ readAgain }) => readAgain,
    Importing: ({ work }) => Option.some(work),
    Imported: () => Option.none(),
  })

export { apply, initial, pendingWorkOf, Phase }
export type { Type }
