/**
 * What a person does to an import: each method dispatches the one event it
 * names to the import's state.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  type FormatKind,
  type FormatSettings,
  ImportEvent,
  type RecordChoice,
  type RecordKey,
} from '@wildflowerhealthio/importer-core'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr } from 'effect'

/**
 * Every way a person changes an import, each an `ImportEvent` dispatched to
 * `ImportState.apply`, so two in one tick compose, each seeing what the one
 * before left. What each does in each phase is the reducer's.
 */
interface ImportMethods {
  /** Read `picks` into a plan to review; nothing for no picks. */
  readonly read: (picks: readonly PickedFile.NamedBytes[]) => void
  /**
   * Make `choice` the reviewer's choice for every record under one of
   * `keys`, while reviewing, keeping the last write's failure.
   */
  readonly choose: (keys: Iterable<RecordKey.Type>, choice: RecordChoice.Type) => void
  /**
   * Merge the record under `key` into `existing`, an existing record the
   * reviewer picked, taking the fields that fill a gap in it, as `choose`
   * makes a choice; nothing when the plan under review no longer holds a
   * record under `key`.
   */
  readonly chooseExisting: (key: RecordKey.Type, existing: FhirResourceWithId) => void
  /**
   * Clear the reviewer's choice for every record under one of `keys`, back
   * to its suggestion, while reviewing, keeping the last write's failure.
   */
  readonly reset: (keys: Iterable<RecordKey.Type>) => void
  /**
   * Make `formatSettings` the settings of `format`, and, while reviewing,
   * read that format's files again under them, plan the batch again and
   * carry the reviewer's choices over.
   */
  readonly applySettings: <K extends FormatKind>(
    format: K,
    formatSettings: FormatSettings[K]
  ) => void
  /**
   * While reviewing, read again every format whose settings were not
   * applied to the plan under review, as a settings change does.
   */
  readonly applySettingsAgain: () => void
  /** Write the plan under review as one transaction, when it is ready to write. */
  readonly importPlan: () => void
  /** Drop whatever is read, planned or written, and go back to choosing files, keeping the settings. */
  readonly startOver: () => void
}

/** The methods that dispatch to `dispatch`, one event each. */
const methodsOf = (dispatch: (event: ImportEvent.Type) => void): ImportMethods => ({
  read: (picks) => {
    dispatch(ImportEvent.FilesPicked({ picks }))
  },
  choose: (keys, choice) => {
    dispatch(ImportEvent.ChoiceMade({ keys: Arr.fromIterable(keys), choice }))
  },
  chooseExisting: (key, existing) => {
    dispatch(ImportEvent.ExistingRecordPicked({ key, existing }))
  },
  reset: (keys) => {
    dispatch(ImportEvent.ChoicesReset({ keys: Arr.fromIterable(keys) }))
  },
  applySettings: (format, formatSettings) => {
    dispatch(ImportEvent.SettingsChanged({ format, settings: formatSettings }))
  },
  applySettingsAgain: () => {
    dispatch(ImportEvent.ReadAgainAsked())
  },
  importPlan: () => {
    dispatch(ImportEvent.ImportAsked())
  },
  startOver: () => {
    dispatch(ImportEvent.StartedOver())
  },
})

export { methodsOf }
export type { ImportMethods }
