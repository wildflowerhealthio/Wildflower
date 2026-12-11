/**
 * An import event: one thing that happened to an import, and the only way
 * its state changes (`ImportMachine.apply`).
 *
 * @remarks
 * It defines the import's own four events, and holds each machine's
 * events as they are.
 *
 * @packageDocumentation
 */
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { type Array as Arr, Data } from 'effect'

import type { FileSet } from '../domain/index.ts'
import type { FormatKind, FormatSettings } from '../formats/index.ts'
import type { PlanningMachine } from '../planning/index.ts'
import type { ReviewMachine } from '../review/index.ts'
import type { WritingMachine } from '../writing/index.ts'

/**
 * What happened.
 *
 * The import's own: `FilesPicked`; `SettingsChanged`, the settings of the
 * file sets of `fileSetIds`, each of `format`, set to `formatSettings`;
 * `ReadAgainAsked`, the files asked to be read again under the settings as
 * set; `StartedOver`.
 *
 * A machine's: `PlanningMachine`, `ReviewMachine` and `WritingMachine`,
 * each holding that machine's `event`.
 */
type Event = Data.TaggedEnum<{
  FilesPicked: { readonly picks: readonly PickedFile.NamedBytes[] }
  SettingsChanged: {
    readonly format: FormatKind
    readonly fileSetIds: Arr.NonEmptyReadonlyArray<FileSet.Id<FormatKind>>
    readonly formatSettings: FormatSettings[FormatKind]
  }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ReadAgainAsked: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  StartedOver: Record<never, never>
  PlanningMachine: { readonly event: PlanningMachine.Event }
  ReviewMachine: { readonly event: ReviewMachine.Event }
  WritingMachine: { readonly event: WritingMachine.Event }
}>

const taggedEnum = Data.taggedEnum<Event>()

/**
 * The settings of the file sets of `fileSetIds`, each of `format`, set to
 * `formatSettings`: the one constructor of a `SettingsChanged`, so a file
 * set's settings always have its own format's type.
 */
const SettingsChanged = <K extends FormatKind>(change: {
  readonly format: K
  /** One file set's id from its picker; every file set id of the format to set them all. */
  readonly fileSetIds: Arr.NonEmptyReadonlyArray<FileSet.Id<K>>
  readonly formatSettings: FormatSettings[K]
}): Event => taggedEnum.SettingsChanged(change)

/** Every event's constructor, and the matcher over them. */
const Event = {
  FilesPicked: taggedEnum.FilesPicked,
  SettingsChanged,
  ReadAgainAsked: taggedEnum.ReadAgainAsked,
  StartedOver: taggedEnum.StartedOver,
  PlanningMachine: taggedEnum.PlanningMachine,
  ReviewMachine: taggedEnum.ReviewMachine,
  WritingMachine: taggedEnum.WritingMachine,
  $match: taggedEnum.$match,
}

export { Event }
