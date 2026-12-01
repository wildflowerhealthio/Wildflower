/**
 * Whether the plan under review was read under the settings the reviewer
 * last set.
 *
 * @packageDocumentation
 */
import { Data, Option } from 'effect'

import { type FormatKind, formatKinds, type FormatSettings } from '../registry.ts'
import type { Phase } from './phase.ts'

/**
 * Whether the plan shown was read under the reviewer's settings.
 *
 * - `Applied`: it was read under every format's settings as set.
 * - `Rereading`: the files are read again under them. The plan shown
 *   stays, and Import waits until the read lands.
 * - `NotApplied`: `formats` have settings that differ from those the plan
 *   was read under. The plan shown, and what Import writes, is the one
 *   read before.
 *
 * Derived, never held: {@link settingsStatusOf}.
 */
type SettingsStatus = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Applied: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Rereading: Record<never, never>
  NotApplied: { readonly formats: readonly FormatKind[] }
}>

const SettingsStatus = Data.taggedEnum<SettingsStatus>()

/** The formats whose settings differ between `readUnder`, as a batch was read, and `settings`, in registry order. */
const formatsChangedBetween = (
  readUnder: FormatSettings,
  settings: FormatSettings
): readonly FormatKind[] => formatKinds.filter((format) => readUnder[format] !== settings[format])

/** A phase that shows a plan under review with its settings status: reviewing or importing. */
type ShowingSettings =
  | Data.TaggedEnum.Value<Phase, 'Reviewing'>
  | Data.TaggedEnum.Value<Phase, 'Importing'>

/**
 * Whether `phase`'s plan under review was read under `settings`, every
 * format's settings as set. `Rereading` while a reviewing phase reads the
 * files again. Else `Applied`, or `NotApplied` for the formats whose
 * settings differ from those the plan was read under.
 */
const settingsStatusOf = (settings: FormatSettings, phase: ShowingSettings): SettingsStatus => {
  if (phase._tag === 'Reviewing' && Option.isSome(phase.readAgain)) {
    return SettingsStatus.Rereading()
  }
  const formats = formatsChangedBetween(phase.planUnderReview.settings, settings)
  return formats.length === 0 ? SettingsStatus.Applied() : SettingsStatus.NotApplied({ formats })
}

export { formatsChangedBetween, SettingsStatus, settingsStatusOf }
