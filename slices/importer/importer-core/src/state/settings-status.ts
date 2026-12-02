/**
 * Whether the planned batch under review was read under the settings the
 * reviewer last set.
 *
 * @packageDocumentation
 */
import { Data } from 'effect'

import { type FormatKind, formatsChangedBetween, type FormatSettings } from '../registry.ts'

/**
 * Whether the plan shown was read under the reviewer's settings.
 *
 * - `Applied`: it was read under every format's settings as set.
 * - `ReadingAgain`: the files are read again under them. The plan shown
 *   stays, and Import waits until the read again finishes.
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
  ReadingAgain: Record<never, never>
  NotApplied: { readonly formats: readonly FormatKind[] }
}>

const SettingsStatus = Data.taggedEnum<SettingsStatus>()

/**
 * Whether a plan read under `readUnder` was read under `asSet`, every
 * format's settings as set. `ReadingAgain` while the files are read again.
 * Else `Applied`, or `NotApplied` for the formats whose settings differ.
 *
 * @param of.asSet - Every format's settings, as set
 * @param of.readUnder - Every format's settings, as the plan was read under them
 * @param of.isReadingAgain - Whether the files are read again
 */
const settingsStatusOf = ({
  asSet,
  readUnder,
  isReadingAgain,
}: {
  readonly asSet: FormatSettings
  readonly readUnder: FormatSettings
  readonly isReadingAgain: boolean
}): SettingsStatus => {
  if (isReadingAgain) return SettingsStatus.ReadingAgain()
  const formats = formatsChangedBetween(readUnder, asSet)
  return formats.length === 0 ? SettingsStatus.Applied() : SettingsStatus.NotApplied({ formats })
}

export { SettingsStatus, settingsStatusOf }
