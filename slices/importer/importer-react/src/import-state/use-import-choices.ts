/**
 * The choices step: the reviewer's choices, and those the last read again
 * could not keep.
 *
 * @packageDocumentation
 */
import type { RecordKey } from '@wildflowerhealthio/importer-core'
import { useContextOrThrow } from '@wildflowerhealthio/react-kitchen-sink'

import type { ImportMethods } from './import-methods.ts'
import { ChoicesNotKeptContext, ImportMethodsContext } from './import-state-contexts.ts'

/** The ways a reviewer chooses for the records of the plan, and the choices the last read again could not keep. */
interface ImportChoices extends Pick<ImportMethods, 'choose' | 'chooseExisting' | 'reset'> {
  /**
   * The keys of the records whose choice the last read again could not
   * keep, until the next choice, reset, read again or import.
   */
  readonly choicesNotKept: readonly RecordKey.Type[]
}

/**
 * The choices of the import of the surrounding `ImportStateProvider`: the
 * methods are the same functions for as long as the provider is mounted,
 * so a component can hand them to a memoised one.
 *
 * @throws When there is no review (choosing files, reading, a read
 *   failed), or no `<ImportStateProvider>` is in the tree
 */
const useImportChoices = (): ImportChoices => {
  const choicesNotKept = useContextOrThrow(ChoicesNotKeptContext)
  const { choose, chooseExisting, reset } = useContextOrThrow(ImportMethodsContext)
  return { choose, chooseExisting, reset, choicesNotKept }
}

export { useImportChoices }
export type { ImportChoices }
