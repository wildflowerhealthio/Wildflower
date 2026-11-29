/**
 * Whether the plan under review was read under the settings the reviewer
 * last set.
 *
 * @packageDocumentation
 */
import { Data } from 'effect'

import { type FormatKind, formatKinds, type FormatSettings } from '../registry.ts'
import type { Review } from './review.ts'

/**
 * Whether the plan shown was read under the reviewer's settings: `Applied`
 * when the review was read under every format's current settings,
 * `Rereading` while the files are read again under them (the plan shown
 * stays, and cannot be imported until the read lands), else `NotApplied`
 * for the formats whose settings differ from those the review was read
 * under: the plan shown, and what Import writes, is the one read before.
 * Derived, never kept: {@link settingsStatusOf}.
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

/**
 * Whether the plan of `review` was read under `settings`: `Rereading` while
 * the files are read again, else `Applied`, or `NotApplied` for the formats
 * whose settings differ from those `review` was read under.
 */
const settingsStatusOf = (
  review: Review,
  isRereading: boolean,
  settings: FormatSettings
): SettingsStatus => {
  if (isRereading) return SettingsStatus.Rereading()
  const formats = formatsChangedBetween(review.settings, settings)
  return formats.length === 0 ? SettingsStatus.Applied() : SettingsStatus.NotApplied({ formats })
}

export { formatsChangedBetween, SettingsStatus, settingsStatusOf }
