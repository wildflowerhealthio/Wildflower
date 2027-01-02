/**
 * The requested settings: what the reviewer last set each file set's
 * settings to, by the file set's id.
 *
 * @remarks
 * It holds one settings value per file set of each format, of that
 * format's own settings type (`FormatSettings`). A file set's id names its
 * format (`FileSetId.Type`), so indexing by a file set's format gives a map
 * keyed by that format's ids whose values are that format's own settings
 * type, and reading a file set's settings needs no cast.
 *
 * @packageDocumentation
 */
import type { FileSetId } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Equal, HashMap, Option } from 'effect'

import type { FormatKind, FormatSettings } from '../../formats/index.ts'
import type * as FileSet from './file-set.ts'

/**
 * Each format's file sets' requested settings, keyed by file set id. It
 * holds only the file sets whose settings were set since they were read.
 *
 * @remarks
 * A file set holds the settings its records were read under
 * (`FileSet.Type`'s `settings`). The two differ only until the plan shown
 * catches up: while a read again is under way, after a read again failed,
 * and after a change made while a write was sent.
 */
type Type = {
  readonly [K in FormatKind]: HashMap.HashMap<FileSetId.Type<K>, FormatSettings[K]>
}

/**
 * No file set's settings set: every file set has the settings it was read
 * under.
 *
 * @remarks
 * Spelled per format, so a format missing from here fails to compile.
 */
const empty: Type = {
  har: HashMap.empty(),
  'lifelabs-pdf': HashMap.empty(),
  dicom: HashMap.empty(),
}

/** `fileSet`'s requested settings: those in `requestedSettings`, else those it was read under, which the reviewer has not changed. */
const requestedSettingsOf = <K extends FormatKind>(
  requestedSettings: Type,
  fileSet: FileSet.Of<K>
): FormatSettings[K] =>
  Option.getOrElse(
    HashMap.get(requestedSettings[fileSet.format], fileSet.id),
    () => fileSet.settings
  )

/**
 * Whether two settings values are the same settings: equal by value
 * (`Equal.equals`), as each format's settings constructor builds them, so
 * settings set back to those a file set was read under are its own again.
 */
const settingsAreEqual = (
  left: FormatSettings[FormatKind],
  right: FormatSettings[FormatKind]
): boolean => Equal.equals(left, right)

/** Whether `fileSet`'s requested settings are not the ones it was read under. */
const hasSettingsChanged = <K extends FormatKind>(
  requestedSettings: Type,
  fileSet: FileSet.Of<K>
): boolean => !settingsAreEqual(requestedSettingsOf(requestedSettings, fileSet), fileSet.settings)

/** What a settings change sets: the settings of the file sets of `fileSetIds`, each of `format`, to `formatSettings`. */
interface SettingsChange<K extends FormatKind> {
  readonly format: K
  readonly fileSetIds: Arr.NonEmptyReadonlyArray<FileSetId.Type<K>>
  readonly formatSettings: FormatSettings[K]
}

/**
 * `requestedSettings` with the settings of the file sets of `change`'s
 * ids set to its settings. Every other file set's stay.
 */
const withSettingsChanged = <K extends FormatKind>(
  requestedSettings: Type,
  { format, fileSetIds, formatSettings }: SettingsChange<K>
): Type => {
  // Annotated: the compiler reads `Type[K]` as this map, but will not take
  // this map back as `Type[K]` while `K` is generic.
  const settingsOfFormat: HashMap.HashMap<FileSetId.Type<K>, FormatSettings[K]> = requestedSettings[
    format
  ]
  return {
    ...requestedSettings,
    [format]: Arr.reduce(fileSetIds, settingsOfFormat, (settingsSoFar, fileSetId) =>
      HashMap.set(settingsSoFar, fileSetId, formatSettings)
    ),
  }
}

export { empty, hasSettingsChanged, requestedSettingsOf, settingsAreEqual, withSettingsChanged }
export type { Type }
