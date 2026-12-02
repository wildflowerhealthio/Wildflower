/**
 * An import event: one thing that happened to an import, and the only way
 * its state changes (`ImportState.apply`).
 *
 * @remarks
 * It defines the import's own four events, and holds each phase's events
 * as they are.
 *
 * @packageDocumentation
 */
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Data } from 'effect'

import type * as PlanningPhase from '../phases/planning-phase.ts'
import type * as ReviewPhase from '../phases/review-phase.ts'
import type * as WritingPhase from '../phases/writing-phase.ts'
import type { FormatKind, FormatSettings } from '../registry.ts'

/**
 * What happened.
 *
 * The import's own: `FilesPicked`; `SettingsChanged`, one format's
 * settings set; `ReadAgainAsked`, the files asked to be read again under
 * the settings as set; `StartedOver`.
 *
 * A phase's: `Planning`, `Review` and `Writing`, each holding that phase's
 * `event`.
 */
type Type = Data.TaggedEnum<{
  FilesPicked: { readonly picks: readonly PickedFile.NamedBytes[] }
  SettingsChanged: {
    readonly format: FormatKind
    readonly settings: FormatSettings[FormatKind]
  }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ReadAgainAsked: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  StartedOver: Record<never, never>
  Planning: { readonly event: PlanningPhase.Event }
  Review: { readonly event: ReviewPhase.Event }
  Writing: { readonly event: WritingPhase.Event }
}>

const taggedEnum = Data.taggedEnum<Type>()

const {
  FilesPicked,
  ReadAgainAsked,
  StartedOver,
  Planning,
  Review,
  Writing,
  $match: match,
} = taggedEnum

/**
 * `format`'s settings set to `settings`: the one constructor of a
 * `SettingsChanged`, so a format's settings always have its own type.
 */
const SettingsChanged = <K extends FormatKind>(change: {
  readonly format: K
  readonly settings: FormatSettings[K]
}): Type => taggedEnum.SettingsChanged(change)

export {
  FilesPicked,
  match,
  Planning,
  ReadAgainAsked,
  Review,
  SettingsChanged,
  StartedOver,
  Writing,
}
export type { Type }
