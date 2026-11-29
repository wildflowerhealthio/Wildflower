import { ImportState } from '@wildflowerhealthio/importer-core'
import type { JSX, ReactNode } from 'react'

import type { ImportMethods } from './import-methods.ts'
import {
  ImportMethodsContext,
  ImportPhaseContext,
  ImportStateContext,
} from './import-state-contexts.ts'

/** What {@link ImportStateContextsProvider} offers. */
interface ImportStateContextsProviderProps {
  /** The import's state: where it is, and what a `ReviewStepsProvider` below reads its steps off. */
  readonly state: ImportState.Type
  /** The import's methods: the same object for as long as the provider is mounted. */
  readonly methods: ImportMethods
  readonly children: ReactNode
}

/**
 * Offers `methods`, where the import is, and `state` itself (for a
 * `ReviewStepsProvider` below) in every phase.
 */
const ImportStateContextsProvider = ({
  state,
  methods,
  children,
}: ImportStateContextsProviderProps): JSX.Element => (
  <ImportMethodsContext.Provider value={methods}>
    <ImportPhaseContext.Provider value={ImportState.phaseOf(state)._tag}>
      <ImportStateContext.Provider value={state}>{children}</ImportStateContext.Provider>
    </ImportPhaseContext.Provider>
  </ImportMethodsContext.Provider>
)

export { ImportStateContextsProvider }
export type { ImportStateContextsProviderProps }
