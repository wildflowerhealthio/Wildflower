/**
 * The read step: what was read.
 *
 * @packageDocumentation
 */
import type { ImportState } from '@wildflowerhealthio/importer-core'
import { useContextOrThrow } from '@wildflowerhealthio/react-kitchen-sink'

import { FilesReadContext } from './import-state-contexts.ts'

/**
 * The files the plan under review was read from, as read (each format's
 * file sets with their notes and the files it could not read, and the
 * files no format recognised), and the instant they were first read at:
 * the same object until a read again lands, a choice or a settings change
 * made meanwhile included.
 *
 * @throws When no `<ReviewStepsProvider>` is in the tree: the screen
 *   renders one only while there is a review
 */
const useFilesRead = (): ImportState.FilesRead => useContextOrThrow(FilesReadContext)

export { useFilesRead }
