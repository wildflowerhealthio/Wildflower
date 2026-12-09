import { useContextOrThrow } from '@wildflowerhealthio/react-kitchen-sink'
import { createContext } from 'react'

import type { ImportActions } from '../use-import-machine.ts'

/**
 * Holds the import's {@link ImportActions} for the review on screen
 * (`ReviewedPlan`), which `ImportActionsProvider` provides: the actions
 * `useImportMachine` returns, the choice actions asking first when a
 * change removes edits. Its value is one object while the authed runner
 * and the query client are the same, so a memoised row or card that reads
 * it is not rendered again by a render of the screen. `null` outside the
 * screen's review.
 */
const ImportActionsContext = createContext<ImportActions | null>(null)
ImportActionsContext.displayName = 'ImportActionsContext'

/**
 * The import's actions, for a component of the review on screen that makes a
 * choice, asks to write, read again or start over, or changes the settings.
 * Throws outside the screen's review, where no one provides them.
 */
const useImportActions = (): ImportActions => useContextOrThrow(ImportActionsContext)

export { ImportActionsContext, useImportActions }
