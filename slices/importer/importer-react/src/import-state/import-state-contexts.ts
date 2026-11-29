/**
 * The contexts an import's state is offered through: one for the methods,
 * whose value never changes, one for where the import is, and one per
 * review step for its data, each fed by a query that answers the same
 * object while the data is the same, so a component reading one step
 * re-renders only when that step changes.
 *
 * @remarks
 * Only the hooks and providers beside this file read these; components call
 * the hooks. `ImportStateProvider` offers the methods, the phase and the
 * state itself at the top; the review steps' contexts are offered only by a
 * `ReviewStepsProvider`, which the screen renders only around what it shows
 * while there is a review, so a review step's hook called anywhere else
 * throws for want of its provider.
 *
 * @packageDocumentation
 */
import type {
  ImportState,
  RecordKey,
  Review,
  WriteFailure,
} from '@wildflowerhealthio/importer-core'
import type { Option } from 'effect'
import { type Context, createContext } from 'react'

import type { ImportMethods } from './import-methods.ts'

/** The import's methods: one object for as long as the provider is mounted. */
const ImportMethodsContext: Context<ImportMethods | null> = createContext<ImportMethods | null>(
  null
)
ImportMethodsContext.displayName = 'ImportMethodsContext'

/** The import's state, read only by `ReviewStepsProvider` to feed the review steps. */
const ImportStateContext: Context<ImportState.Type | null> = createContext<ImportState.Type | null>(
  null
)
ImportStateContext.displayName = 'ImportStateContext'

/** Where the import is (`ImportState.phaseOf`'s tag). */
const ImportPhaseContext: Context<ImportState.Phase['_tag'] | null> = createContext<
  ImportState.Phase['_tag'] | null
>(null)
ImportPhaseContext.displayName = 'ImportPhaseContext'

/** The files the plan under review was read from, and when (`ImportState.filesReadOf`). */
const FilesReadContext: Context<ImportState.FilesRead | null> =
  createContext<ImportState.FilesRead | null>(null)
FilesReadContext.displayName = 'FilesReadContext'

/** Every format's settings as set, and whether the plan under review was read under them (`ImportState.settingsAsSetOf`). */
const SettingsAsSetContext: Context<ImportState.SettingsAsSet | null> =
  createContext<ImportState.SettingsAsSet | null>(null)
SettingsAsSetContext.displayName = 'SettingsAsSetContext'

/** The keys of the choices the last read again could not keep (`ImportState.choicesNotKeptOf`). */
const ChoicesNotKeptContext: Context<readonly RecordKey.Type[] | null> = createContext<
  readonly RecordKey.Type[] | null
>(null)
ChoicesNotKeptContext.displayName = 'ChoicesNotKeptContext'

/** The review of the plan, resolved (`ImportState.reviewOf`). */
const ReviewContext: Context<Review | null> = createContext<Review | null>(null)
ReviewContext.displayName = 'ReviewContext'

/** Why the last write did not end in an import, when one was sent (`ImportState.writeFailureOf`). */
const WriteFailureContext: Context<Option.Option<WriteFailure.Type> | null> =
  createContext<Option.Option<WriteFailure.Type> | null>(null)
WriteFailureContext.displayName = 'WriteFailureContext'

export {
  ChoicesNotKeptContext,
  FilesReadContext,
  ImportMethodsContext,
  ImportPhaseContext,
  ImportStateContext,
  ReviewContext,
  SettingsAsSetContext,
  WriteFailureContext,
}
