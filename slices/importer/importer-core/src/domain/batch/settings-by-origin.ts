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
 * Each format's file sets' settings as the reviewer last set them, keyed by
 * origin (`FileSetOrigin.idOf`). It holds only the file sets whose settings
 * were set since they were read.
 *
 * @remarks
 * A file set holds the settings its records were read under
 * (`FileSet.Type`'s `settings`). The two differ only until the plan shown
 * catches up: while a read again is under way, after a read again failed,
 * and after a change made while a write was sent.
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

/** The settings the reviewer last set for `fileSet`: those in `settingsByOrigin`, else those it was read under, which nothing has changed. */
const lastSetSettingsOf = <K extends FormatKind>(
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
): boolean => lastSetSettingsOf(settingsByOrigin, fileSet) !== fileSet.settings

/** What a settings change sets: the settings of the file sets of `origins`, each of `format`, to `formatSettings`. */
interface SettingsChange<K extends FormatKind> {
  readonly format: K
  readonly origins: Arr.NonEmptyReadonlyArray<FileSetOrigin.Of<K>>
  readonly formatSettings: FormatSettings[K]
}

/**
 * `settingsByOrigin` with the settings of the file sets of `change`'s
 * origins set to its settings. Every other file set's stay.
 */
const withSettingsChanged = <K extends FormatKind>(
  settingsByOrigin: Type,
  { format, origins, formatSettings }: SettingsChange<K>
): Type => {
  // Annotated: the compiler reads `Type[K]` as this map, but will not take
  // this map back as `Type[K]` while `K` is generic.
  const settingsOfFormat: TextKeyedMap.Type<
    FileSetOrigin.Of<K>,
    FormatSettings[K]
  > = settingsByOrigin[format]
  return {
    ...settingsByOrigin,
    [format]: Arr.reduce(origins, settingsOfFormat, (settingsSoFar, origin) =>
      TextKeyedMap.modifyAt(settingsSoFar, origin, () => Option.some(formatSettings))
    ),
  }
}

export { empty, hasSettingsChanged, lastSetSettingsOf, withSettingsChanged }
export type { Type }
