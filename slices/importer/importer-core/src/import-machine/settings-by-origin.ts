/**
 * The settings of file sets as the reviewer last set them, by the file
 * set's origin.
 *
 * @remarks
 * A sketch for review: types only.
 *
 * It is `FormatSettings` one level down: that type holds one settings
 * value per format, this holds one per file set of each format. Indexing
 * by an origin's format gives a map whose values are that format's own
 * settings type, so reading a file set's settings needs no cast.
 *
 * @packageDocumentation
 */
import type { TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'

import type { FileSetOrigin } from '../domain/index.ts'
import type { FormatKind, FormatSettings } from '../formats/index.ts'

/**
 * Each format's file sets' settings as last set, keyed by origin
 * (`FileSetOrigin.idOf`). A file set it does not hold has the settings it
 * was read under.
 */
type SettingsByOrigin = {
  readonly [K in FormatKind]: TextKeyedMap.Type<FileSetOrigin.Of<K>, FormatSettings[K]>
}

export type { SettingsByOrigin }
