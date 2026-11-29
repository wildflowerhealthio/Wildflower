/**
 * The import of the plan: how to start it, whether it is in flight, and why
 * the last one did not end in an import.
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

/** The import of the plan under review: how to start it, whether it is in flight, and why the last one did not end in an import. */
interface PlanImport extends Pick<ImportMethods, 'importPlan'> {
  /** Why the last write did not end in an import, while reviewing after one was sent. */
  readonly writeFailure: Option.Option<WriteFailure.Type>
  /** Whether the write is in flight: nothing can be changed until it settles. */
  readonly isImporting: boolean
}

/**
 * The import of the plan under review of the surrounding
 * `ImportStateProvider`.
 *
 * @throws When no `<ReviewStepsProvider>` is in the tree: the screen
 *   renders one only while there is a review
 */
const usePlanImport = (): PlanImport => {
  const writeFailure = useContextOrThrow(WriteFailureContext)
  const phase = useContextOrThrow(ImportPhaseContext)
  const { importPlan } = useContextOrThrow(ImportMethodsContext)
  return { importPlan, writeFailure, isImporting: phase === 'Importing' }
}

export { usePlanImport }
export type { PlanImport }
