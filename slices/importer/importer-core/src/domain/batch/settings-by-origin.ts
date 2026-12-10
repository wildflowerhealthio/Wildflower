/**
 * The settings of file sets as the reviewer last set them, by the file
 * set's origin.
 *
 * @remarks
 * It holds one settings value per file set of each format, of that
 * format's own settings type (`FormatSettings`). Indexing
 * by an origin's format gives a map whose values are that format's own
 * settings type, so reading a file set's settings needs no cast.
 *
 * @packageDocumentation
 */
import { TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Option } from 'effect'

import type { FormatKind, FormatSettings } from '../../formats/index.ts'
import * as FileSetOrigin from '../records/file-set-origin.ts'
import type * as FileSet from './file-set.ts'

/**
 * Each format's file sets' settings as last set, keyed by origin
 * (`FileSetOrigin.idOf`). A file set it does not hold has the settings it
 * was read under.
 */
type Type = {
  readonly [K in FormatKind]: TextKeyedMap.Type<FileSetOrigin.Of<K>, FormatSettings[K]>
}

/**
 * No file set's settings set: every file set has the settings it was read
 * under.
 *
 * @remarks
 * Spelled per format, so a format missing from here fails to compile.
 */
const empty: Type = {
  har: TextKeyedMap.empty(FileSetOrigin.idOf),
  'lifelabs-pdf': TextKeyedMap.empty(FileSetOrigin.idOf),
  dicom: TextKeyedMap.empty(FileSetOrigin.idOf),
}

/** `fileSet`'s settings as last set in `settingsByOrigin`, else those it was read under. */
const settingsOf = <K extends FormatKind>(
  settingsByOrigin: Type,
  fileSet: FileSet.Of<K>
): FormatSettings[K] =>
  Option.getOrElse(
    TextKeyedMap.get(settingsByOrigin[fileSet.origin.format], fileSet.origin),
    () => fileSet.settings
  )

/** Whether `fileSet`'s settings as last set in `settingsByOrigin` are not the ones it was read under. */
const hasSettingsChanged = <K extends FormatKind>(
  settingsByOrigin: Type,
  fileSet: FileSet.Of<K>
): boolean => settingsOf(settingsByOrigin, fileSet) !== fileSet.settings

/** What a settings change sets: the settings of the file sets of `origins`, each of `format`, to `formatSettings`. */
interface SettingsChange<K extends FormatKind> {
  readonly format: K
  readonly origins: Arr.NonEmptyReadonlyArray<FileSetOrigin.Of<K>>
  readonly formatSettings: FormatSettings[K]
}

/** The settings of `change`'s format's file sets in `settingsByOrigin`, with `change` made. */
const settingsOfFormatChanged = <K extends FormatKind>(
  settingsByOrigin: Type,
  { format, origins, formatSettings }: SettingsChange<K>
): TextKeyedMap.Type<FileSetOrigin.Of<K>, FormatSettings[K]> => {
  const settingsOfFormat: TextKeyedMap.Type<
    FileSetOrigin.Of<K>,
    FormatSettings[K]
  > = settingsByOrigin[format]
  return Arr.reduce(origins, settingsOfFormat, (settingsSoFar, origin) =>
    TextKeyedMap.modifyAt(settingsSoFar, origin, () => Option.some(formatSettings))
  )
}

/**
 * `settingsByOrigin` with the settings of the file sets of `change`'s
 * origins set to its settings. Every other file set's stay.
 */
const withSettingsChanged = (settingsByOrigin: Type, change: SettingsChange<FormatKind>): Type => ({
  ...settingsByOrigin,
  [change.format]: settingsOfFormatChanged(settingsByOrigin, change),
})

export { empty, hasSettingsChanged, settingsOf, withSettingsChanged }
export type { Type }
