/**
 * A file set's settings: settings of its format's own type, beside the file
 * set they are for.
 *
 * @remarks
 * A sketch for review: types and signatures, no bodies.
 *
 * This is the one place a format's tag and a settings value are tied
 * together. The registry ties a format to its settings *type*
 * (`FormatSettings[K]`); this ties one file set to its settings *value*.
 * Everything that holds settings holds them as this pair: a file set as read
 * (`FileSet`), the settings as set (`SettingsAsSet`), a settings change
 * (`ImportMachine.Event`'s `SettingsChanged`) and a read again
 * (`PlanningMachine.SideEffect`'s `ReadFilesAgain`).
 *
 * @packageDocumentation
 */
import type { FormatKind, FormatSettings } from '../../formats/index.ts'
import type * as FileSetOrigin from '../records/file-set-origin.ts'

/** The settings of one file set of the format `K`, of that format's own settings type. */
interface Of<K extends FormatKind> {
  /** The file set the settings are for. */
  readonly origin: FileSetOrigin.Of<K>
  readonly settings: FormatSettings[K]
}

/**
 * A file set's settings, whatever its format.
 *
 * @remarks
 * One member per format, not `Of<FormatKind>`: in `Of<FormatKind>` the
 * format and the settings are each any format's, so a DICOM file set could
 * hold LifeLabs settings. A function that needs the two to agree takes
 * `Of<K>`, as `decodeFormat` takes its `K` today, and accepts a `Type`.
 */
type Type = { readonly [K in FormatKind]: Of<K> }[FormatKind]

/** `origin`'s file set under its format's default in `defaults`: what a first read reads every file set under. */
declare const underDefault: <K extends FormatKind>(
  defaults: FormatSettings,
  origin: FileSetOrigin.Of<K>
) => Of<K>

/** The id of the file set the settings are for (`FileSetOrigin.idOf`). */
declare const fileSetIdOf: (fileSetSettings: Type) => string

/**
 * Whether `fileSetSettings` is a file set of `format`: the one check that
 * narrows a {@link Type} to its format's {@link Of}, by comparing its
 * origin's format.
 */
declare const isOfFormat: <K extends FormatKind>(
  format: K
) => (fileSetSettings: Type) => fileSetSettings is Type & Of<K>

export { fileSetIdOf, isOfFormat, underDefault }
export type { Of, Type }
