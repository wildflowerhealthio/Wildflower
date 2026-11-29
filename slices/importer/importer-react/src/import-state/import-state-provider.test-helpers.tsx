import { type ImportEvent, ImportState } from '@wildflowerhealthio/importer-core'
import { type JSX, type ReactNode, useMemo, useReducer } from 'react'

import { methodsOf } from './import-methods.ts'
import { ImportStateContextsProvider } from './import-state-contexts-provider.tsx'
import { ReviewStepsProvider } from './review-steps-provider.tsx'

/** What {@link TestImportStateProvider} holds. */
interface TestImportStateProviderProps {
  /** The state it starts from: one with a review, since it offers the review's steps. */
  readonly state: ImportState.Type
  /** Told of each event a method dispatches, before the state takes it. */
  readonly onEvent?: (event: ImportEvent.Type) => void
  readonly children: ReactNode
}

/** Does nothing with an event. */
const ignoreEvent = (): void => {}

/**
 * Holds `state` in `useReducer(ImportState.apply, …)` and offers it to the
 * hooks below as `ImportStateProvider` does, with a `ReviewStepsProvider`
 * around `children` as the screen puts one around what it shows while
 * there is a review, but runs no work: the state moves on only by the
 * methods' events.
 */
const TestImportStateProvider = ({
  state,
  onEvent = ignoreEvent,
  children,
}: TestImportStateProviderProps): JSX.Element => {
  const [importState, dispatch] = useReducer(ImportState.apply, state)
  const methods = useMemo(
    () =>
      methodsOf((event) => {
        onEvent(event)
        dispatch(event)
      }),
    [onEvent]
  )
  return (
    <ImportStateContextsProvider state={importState} methods={methods}>
      <ReviewStepsProvider>{children}</ReviewStepsProvider>
    </ImportStateContextsProvider>
  )
}

export { TestImportStateProvider }
export type { TestImportStateProviderProps }
