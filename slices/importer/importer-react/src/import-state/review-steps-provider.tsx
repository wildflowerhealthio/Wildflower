import { ImportState } from '@wildflowerhealthio/importer-core'
import { useContextOrThrow } from '@wildflowerhealthio/react-kitchen-sink'
import { Option } from 'effect'
import type { JSX, ReactNode } from 'react'

import {
  ChoicesNotKeptContext,
  FilesReadContext,
  ImportStateContext,
  ReviewContext,
  SettingsAsSetContext,
  WriteFailureContext,
} from './import-state-contexts.ts'

/** What {@link ReviewStepsProvider} wraps. */
interface ReviewStepsProviderProps {
  readonly children: ReactNode
}

/** `answer`'s value: a review step there is while there is a review. */
const whileReviewed = <A,>(answer: Option.Option<A>): A =>
  Option.getOrThrowWith(
    answer,
    () => new Error('A ReviewStepsProvider is rendered only while there is a review')
  )

/**
 * Offers the steps of the review to the hooks below, each in its own
 * context, read off the import's state (from the surrounding
 * `ImportStateProvider`) by a query that answers the same object while that
 * step's data is the same: the files read, the settings as set, the choices
 * not kept, the review, and the last write's failure.
 *
 * @remarks
 * Rendered only around what is shown while there is a review (reviewing,
 * importing, imported), so a review step's hook is callable only there.
 *
 * @throws When there is no review, or no `<ImportStateProvider>` is in the tree
 */
const ReviewStepsProvider = ({ children }: ReviewStepsProviderProps): JSX.Element => {
  const state = useContextOrThrow(ImportStateContext)
  return (
    <FilesReadContext.Provider value={whileReviewed(ImportState.filesReadOf(state))}>
      <SettingsAsSetContext.Provider value={whileReviewed(ImportState.settingsAsSetOf(state))}>
        <ChoicesNotKeptContext.Provider value={ImportState.choicesNotKeptOf(state)}>
          <ReviewContext.Provider value={whileReviewed(ImportState.reviewOf(state))}>
            <WriteFailureContext.Provider value={ImportState.writeFailureOf(state)}>
              {children}
            </WriteFailureContext.Provider>
          </ReviewContext.Provider>
        </ChoicesNotKeptContext.Provider>
      </SettingsAsSetContext.Provider>
    </FilesReadContext.Provider>
  )
}

export { ReviewStepsProvider }
export type { ReviewStepsProviderProps }
