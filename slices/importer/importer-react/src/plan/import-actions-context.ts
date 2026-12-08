import { useContextOrThrow } from '@wildflowerhealthio/react-kitchen-sink'
import { createContext } from 'react'

import type { ImportActions } from '../use-import-machine.ts'

/**
 * Holds the import's {@link ImportActions} for the review on screen
 * (`ReviewedPlan`), which `ImporterScreen` provides. Its value is the one
 * actions object `useImportMachine` returns, the same while the authed
 * runner and the query client are, so a memoised row or card that reads it
 * is not rendered again by a render of the screen. `null` outside the
 * screen's review.
 */
const ImportActionsContext = createContext<ImportActions | null>(null)
ImportActionsContext.displayName = 'ImportActionsContext'

/**
 * The import's actions, for a component of the review on screen that makes a
 * choice, asks to import, read again or start over, or changes the settings.
 * Throws outside the screen's review, where no one provides them.
 */
const useImportActions = (): ImportActions => useContextOrThrow(ImportActionsContext)

export { ImportActionsContext, useImportActions }
