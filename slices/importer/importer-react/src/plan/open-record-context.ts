import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { useContextOrThrow } from '@wildflowerhealthio/react-kitchen-sink'
import { createContext } from 'react'

/**
 * Holds the import plan page's `openRecord`, which opens the sheet of the
 * record under a key (`useRecordSheet`), for the records decided
 * automatically, which the page provides it to. Its value is that one
 * function, the same on every render, so a memoised row that reads it is not
 * rendered again by a render of the page. `null` outside the page.
 */
const OpenRecordContext = createContext<((key: RecordKey.Type) => void) | null>(null)
OpenRecordContext.displayName = 'OpenRecordContext'

/**
 * Opens the sheet of the record under a key, for a row of the records
 * decided automatically. Throws when no import plan page is above it.
 */
const useOpenRecord = (): ((key: RecordKey.Type) => void) => useContextOrThrow(OpenRecordContext)

export { OpenRecordContext, useOpenRecord }
