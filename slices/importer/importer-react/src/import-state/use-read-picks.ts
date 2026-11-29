/**
 * The read step's way in: reading the picks.
 *
 * @packageDocumentation
 */
import { useContextOrThrow } from '@wildflowerhealthio/react-kitchen-sink'

import type { ImportMethods } from './import-methods.ts'
import { ImportMethodsContext } from './import-state-contexts.ts'

/** Read the picks into a plan to review; nothing for no picks. */
type ReadPicks = ImportMethods['read']

/**
 * The way the import of the surrounding `ImportStateProvider` reads picks,
 * in every phase: the same function for as long as the provider is mounted.
 *
 * @throws When no `<ImportStateProvider>` is in the tree
 */
const useReadPicks = (): ReadPicks => useContextOrThrow(ImportMethodsContext).read

export { useReadPicks }
export type { ReadPicks }
