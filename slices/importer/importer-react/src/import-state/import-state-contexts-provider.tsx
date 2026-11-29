import { ImportState } from '@wildflowerhealthio/importer-core'
import { Option } from 'effect'
import type { JSX, ReactNode } from 'react'

import type { ImportMethods } from './import-methods.ts'
import {
  ChoicesNotKeptContext,
  FilesReadContext,
  ImportMethodsContext,
  ImportPhaseContext,
  ReviewContext,
  SettingsAsSetContext,
  WriteFailureContext,
} from './import-state-contexts.ts'

/** What {@link ImportStateContextsProvider} offers. */
interface ImportStateContextsProviderProps {
  /** The import's state, each step's data read off it by its query. */
  readonly state: ImportState.Type
  /** The import's methods: the same object for as long as the provider is mounted. */
  readonly methods: ImportMethods
  readonly children: ReactNode
}

/**
 * Offers `state` and `methods` to the step hooks below: the methods in one
 * context, and each step's data in its own, read off `state` by a query
 * that answers the same object while that step's data is the same. Each
 * step's data but the phase's is `null` while there is no review.
 *
 * @remarks
 * Every provider is rendered in every phase, so the tree below keeps its
 * elements whatever the phase.
 */
const ImportStateContextsProvider = ({
  state,
  methods,
  children,
}: ImportStateContextsProviderProps): JSX.Element => {
  const review = ImportState.reviewOf(state)
  const hasReview = Option.isSome(review)
  return (
    <ImportMethodsContext.Provider value={methods}>
      <ImportPhaseContext.Provider value={ImportState.phaseOf(state)._tag}>
        <FilesReadContext.Provider value={Option.getOrNull(ImportState.filesReadOf(state))}>
          <SettingsAsSetContext.Provider
            value={Option.getOrNull(ImportState.settingsAsSetOf(state))}
          >
            <ChoicesNotKeptContext.Provider
              value={hasReview ? ImportState.choicesNotKeptOf(state) : null}
            >
              <ReviewContext.Provider value={Option.getOrNull(review)}>
                <WriteFailureContext.Provider
                  value={hasReview ? ImportState.writeFailureOf(state) : null}
                >
                  {children}
                </WriteFailureContext.Provider>
              </ReviewContext.Provider>
            </ChoicesNotKeptContext.Provider>
          </SettingsAsSetContext.Provider>
        </FilesReadContext.Provider>
      </ImportPhaseContext.Provider>
    </ImportMethodsContext.Provider>
  )
}

export { ImportStateContextsProvider }
export type { ImportStateContextsProviderProps }
