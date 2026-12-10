/**
 * The settings as set: what the reviewer set on file sets since the batch
 * under review was read.
 *
 * @remarks
 * A sketch for review: types and signatures, no bodies.
 *
 * The import holds it beside a review, at Reviewing and Writing. It
 * replaces `ImportMachine.State`'s `settings`, which holds every format's
 * settings at every phase. Outside a review there is no file set to set
 * anything on, so a new import starts from each format's default.
 *
 * @packageDocumentation
 */
import type { TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import type { Array as Arr } from 'effect'

import type { BatchAsRead } from '../domain/batch/batch-as-read.ts'
import type * as FileSetSettings from '../domain/batch/file-set-settings.ts'
import type * as FileSet from '../domain/batch/file-set.ts'
import type { FileSetOrigin } from '../domain/index.ts'
import type { FormatKind, FormatSettings } from '../formats/index.ts'

/**
 * The settings set since the batch was read, by file set
 * (`FileSetOrigin.idOf`). A file set it does not hold is as read.
 */
type Type = TextKeyedMap.Type<FileSetOrigin.Type, FileSetSettings.Type>

/** Nothing set: every file set is as read. What a review starts with. */
declare const empty: Type

/**
 * `asSet` with each of `fileSetSettings` set. One file set's picker gives
 * one; "Apply to all" gives one per file set of the format, each with the
 * same settings.
 */
declare const withSet: (
  asSet: Type,
  fileSetSettings: Arr.NonEmptyReadonlyArray<FileSetSettings.Type>
) => Type

/** `fileSet`'s settings as set: those set on it since it was read, else those it was read under. What its picker shows. */
declare const settingsOf: <K extends FormatKind>(
  asSet: Type,
  fileSet: FileSet.Of<K>
) => FormatSettings[K]

/**
 * The file sets of `batch` whose settings as set are not the ones they
 * were read under, each with its settings as set, in plan order: what a
 * read again reads, and what `SettingsStatus.NotApplied` names.
 */
declare const notAppliedIn: (asSet: Type, batch: BatchAsRead) => readonly FileSetSettings.Type[]

export { empty, notAppliedIn, settingsOf, withSet }
export type { Type }
