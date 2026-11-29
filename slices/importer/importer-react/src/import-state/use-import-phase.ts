/**
 * Where an import is, and the way back to choosing files.
 *
 * @packageDocumentation
 */
import type { ImportState } from '@wildflowerhealthio/importer-core'
import { useContextOrThrow } from '@wildflowerhealthio/react-kitchen-sink'

import { ImportMethodsContext, ImportPhaseContext } from './import-state-contexts.ts'

/** Where an import is, and the way back to choosing files. */
interface ImportPhase {
  /** Choosing files, reading them, unable to plan them, reviewing the plan, writing it, or done. */
  readonly phase: ImportState.Phase['_tag']
  /** Drop whatever is read, planned or written, and go back to choosing files, keeping the settings. */
  readonly startOver: () => void
}

/**
 * Where the import of the surrounding `ImportStateProvider` is, in every
 * phase; it changes only when the phase does.
 *
 * @throws When no `<ImportStateProvider>` is in the tree
 */
const useImportPhase = (): ImportPhase => {
  const phase = useContextOrThrow(ImportPhaseContext)
  const { startOver } = useContextOrThrow(ImportMethodsContext)
  return { phase, startOver }
}

export { useImportPhase }
export type { ImportPhase }
