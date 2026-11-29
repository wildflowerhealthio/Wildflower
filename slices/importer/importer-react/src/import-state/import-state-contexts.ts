/**
 * The contexts an import's state is offered through: one for the methods,
 * whose value never changes, and one per step for its data, each fed by a
 * query that answers the same object while the data is the same, so a
 * component reading one step re-renders only when that step changes.
 *
 * @remarks
 * Only the step hooks beside this file read these; components call the
 * hooks. Each data context but the phase's is `null` while there is no
 * review (choosing files, reading, a read failed), so a hook reading one
 * throws there, as it does outside an `ImportStateProvider`.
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
import { createContext } from 'react'

import type { ImportMethods } from './import-methods.ts'

/** The import's methods: one object for as long as the provider is mounted. */
const ImportMethodsContext = createContext<ImportMethods | null>(null)
ImportMethodsContext.displayName = 'ImportMethodsContext'

/** Where the import is (`ImportState.phaseOf`'s tag). */
const ImportPhaseContext = createContext<ImportState.Phase['_tag'] | null>(null)
ImportPhaseContext.displayName = 'ImportPhaseContext'

/** The files the plan under review was read from, and when (`ImportState.filesReadOf`). */
const FilesReadContext = createContext<ImportState.FilesRead | null>(null)
FilesReadContext.displayName = 'FilesReadContext'

/** Every format's settings as set, and whether the plan under review was read under them (`ImportState.settingsAsSetOf`). */
const SettingsAsSetContext = createContext<ImportState.SettingsAsSet | null>(null)
SettingsAsSetContext.displayName = 'SettingsAsSetContext'

/** The keys of the choices the last read again could not keep (`ImportState.choicesNotKeptOf`). */
const ChoicesNotKeptContext = createContext<readonly RecordKey.Type[] | null>(null)
ChoicesNotKeptContext.displayName = 'ChoicesNotKeptContext'

/** The review of the plan, resolved (`ImportState.reviewOf`). */
const ReviewContext = createContext<Review | null>(null)
ReviewContext.displayName = 'ReviewContext'

/** Why the last write did not end in an import, when one was sent (`ImportState.writeFailureOf`). */
const WriteFailureContext = createContext<Option.Option<WriteFailure.Type> | null>(null)
WriteFailureContext.displayName = 'WriteFailureContext'

export {
  ChoicesNotKeptContext,
  FilesReadContext,
  ImportMethodsContext,
  ImportPhaseContext,
  ReviewContext,
  SettingsAsSetContext,
  WriteFailureContext,
}
