/**
 * The read step: reading the picks, and what was read.
 *
 * @packageDocumentation
 */
import type { ImportState } from '@wildflowerhealthio/importer-core'
import { useContextOrThrow } from '@wildflowerhealthio/react-kitchen-sink'

import type { ImportMethods } from './import-methods.ts'
import { FilesReadContext, ImportMethodsContext } from './import-state-contexts.ts'

/** Read the picks into a plan to review; nothing for no picks. */
type ReadPicks = ImportMethods['read']

/**
 * The way the import of the surrounding `ImportStateProvider` reads picks,
 * in every phase: the same function for as long as the provider is mounted.
 *
 * @throws When no `<ImportStateProvider>` is in the tree
 */
const useReadPicks = (): ReadPicks => useContextOrThrow(ImportMethodsContext).read

/**
 * The files the plan under review was read from, as read (each format's
 * file sets with their notes and the files it could not read, and the
 * files no format recognised), and the instant they were first read at:
 * the same object until a read again lands, a choice or a settings change
 * made meanwhile included.
 *
 * @throws When there is no review (choosing files, reading, a read
 *   failed), or no `<ImportStateProvider>` is in the tree
 */
const useFilesRead = (): ImportState.FilesRead => useContextOrThrow(FilesReadContext)

export { useFilesRead, useReadPicks }
export type { ReadPicks }
