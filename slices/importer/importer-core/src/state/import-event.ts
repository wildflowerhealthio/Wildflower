/**
 * An import event: one thing that happened to an import, the only way its
 * state changes (`ImportState.apply`).
 *
 * @packageDocumentation
 */
import type { BatchEntryOutcome } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Data, type DateTime } from 'effect'

import type * as RecordKey from '../pipeline/4-group/record-key.ts'
import type * as ImportPlan from '../pipeline/plan/import-plan.ts'
import type * as RecordChoice from '../pipeline/plan/record-choice.ts'
import type { BatchCopies } from '../read/read-batch-copies.ts'
import type { FormatKind, FormatSettings } from '../registry.ts'

/**
 * What happened: something the person did, or the report of a piece of work
 * the state asked for (`Work`).
 *
 * The person's: `FilesPicked`; `SettingsChanged`, one format's settings set;
 * `ReadAgainAsked`, the files asked to be read again under the settings as
 * set; `ChoiceMade` and `ChoicesReset` for the records under `keys`;
 * `ExistingRecordPicked`, an existing record picked for the record under
 * `key` to merge into; `ImportAsked`; `StartedOver`.
 *
 * The reports, each carrying the `generation` its work was started under:
 * `ReadLanded` (the picks read and planned, at `readAt`) or `ReadFailed`;
 * `ReadAgainLanded` (the batch read again and planned) or `ReadAgainFailed`;
 * `WriteAnswered` (every entry's outcome) or `WriteUnanswered`, nothing
 * saying whether it landed.
 */
type Type = Data.TaggedEnum<{
  FilesPicked: { readonly picks: readonly PickedFile.NamedBytes[] }
  SettingsChanged: {
    readonly format: FormatKind
    readonly settings: FormatSettings[FormatKind]
  }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ReadAgainAsked: Record<never, never>
  ChoiceMade: { readonly keys: readonly RecordKey.Type[]; readonly choice: RecordChoice.Type }
  ChoicesReset: { readonly keys: readonly RecordKey.Type[] }
  ExistingRecordPicked: { readonly key: RecordKey.Type; readonly existing: FhirResourceWithId }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ImportAsked: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  StartedOver: Record<never, never>
  ReadLanded: {
    readonly generation: number
    readonly batchCopies: BatchCopies
    readonly plan: ImportPlan.Type
    readonly readAt: DateTime.Utc
  }
  ReadFailed: { readonly generation: number }
  ReadAgainLanded: {
    readonly generation: number
    readonly batchCopies: BatchCopies
    readonly plan: ImportPlan.Type
  }
  ReadAgainFailed: { readonly generation: number }
  WriteAnswered: { readonly generation: number; readonly outcomes: readonly BatchEntryOutcome[] }
  WriteUnanswered: { readonly generation: number }
}>

const taggedEnum = Data.taggedEnum<Type>()

const {
  FilesPicked,
  ReadAgainAsked,
  ChoiceMade,
  ChoicesReset,
  ExistingRecordPicked,
  ImportAsked,
  StartedOver,
  ReadLanded,
  ReadFailed,
  ReadAgainLanded,
  ReadAgainFailed,
  WriteAnswered,
  WriteUnanswered,
  $match: match,
} = taggedEnum

/**
 * `format`'s settings set to `settings`: the one constructor of a
 * `SettingsChanged`, so a format's settings always have its own type.
 */
const SettingsChanged = <K extends FormatKind>(change: {
  readonly format: K
  readonly settings: FormatSettings[K]
}): Type => taggedEnum.SettingsChanged(change)

export {
  ChoiceMade,
  ChoicesReset,
  ExistingRecordPicked,
  FilesPicked,
  ImportAsked,
  match,
  ReadAgainAsked,
  ReadAgainFailed,
  ReadAgainLanded,
  ReadFailed,
  ReadLanded,
  SettingsChanged,
  StartedOver,
  WriteAnswered,
  WriteUnanswered,
}
export type { Type }
