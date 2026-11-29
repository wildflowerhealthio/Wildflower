/**
 * The write step: writing the plan, whether it is being written, and why the
 * last write did not end in an import.
 *
 * @packageDocumentation
 */
import type { WriteFailure } from '@wildflowerhealthio/importer-core'
import { useContextOrThrow } from '@wildflowerhealthio/react-kitchen-sink'
import type { Option } from 'effect'

import type { ImportMethods } from './import-methods.ts'
import {
  ImportMethodsContext,
  ImportPhaseContext,
  WriteFailureContext,
} from './import-state-contexts.ts'

/** Writing the plan under review: the way to, whether it is in flight, and why the last write did not end in an import. */
interface ImportWriting extends Pick<ImportMethods, 'importPlan'> {
  /** Why the last write did not end in an import, while reviewing after one was sent. */
  readonly writeFailure: Option.Option<WriteFailure.Type>
  /** Whether the write is in flight: nothing can be changed until it settles. */
  readonly isImporting: boolean
}

/**
 * The writing of the import of the surrounding `ImportStateProvider`.
 *
 * @throws When there is no review (choosing files, reading, a read
 *   failed), or no `<ImportStateProvider>` is in the tree
 */
const useImportWriting = (): ImportWriting => {
  const writeFailure = useContextOrThrow(WriteFailureContext)
  const phase = useContextOrThrow(ImportPhaseContext)
  const { importPlan } = useContextOrThrow(ImportMethodsContext)
  return { importPlan, writeFailure, isImporting: phase === 'Importing' }
}

export { useImportWriting }
export type { ImportWriting }
