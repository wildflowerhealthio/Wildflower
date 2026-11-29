/**
 * The settings step: every format's settings as set, whether the plan shown
 * was read under them, and the ways to change them.
 *
 * @packageDocumentation
 */
import type { ImportState } from '@wildflowerhealthio/importer-core'
import { useContextOrThrow } from '@wildflowerhealthio/react-kitchen-sink'

import type { ImportMethods } from './import-methods.ts'
import { ImportMethodsContext, SettingsAsSetContext } from './import-state-contexts.ts'

/**
 * Every format's settings as the reviewer last set them, whether the plan
 * shown was read under them, and the ways to change them.
 */
interface ImportSettings
  extends ImportState.SettingsAsSet, Pick<ImportMethods, 'applySettings' | 'applySettingsAgain'> {}

/**
 * The settings of the import of the surrounding `ImportStateProvider`: they
 * and their status are the same objects while they are, a choice made
 * meanwhile included; the methods are the same functions for as long as the
 * provider is mounted.
 *
 * @throws When there is no review (choosing files, reading, a read
 *   failed), or no `<ImportStateProvider>` is in the tree
 */
const useImportSettings = (): ImportSettings => {
  const { settings, status } = useContextOrThrow(SettingsAsSetContext)
  const { applySettings, applySettingsAgain } = useContextOrThrow(ImportMethodsContext)
  return { settings, status, applySettings, applySettingsAgain }
}

export { useImportSettings }
export type { ImportSettings }
