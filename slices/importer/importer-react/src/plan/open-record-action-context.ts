import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { useContextOrThrow } from '@wildflowerhealthio/react-kitchen-sink'
import { createContext } from 'react'

/**
 * Holds the action that opens the sheet of the record under a key, for the
 * plan's rows and cards, which `RecordSheetHost` provides it to. Its
 * value is that one function, the same on every render, so a memoised row or
 * card that reads it is not rendered again by a render of the page. `null`
 * outside the host.
 */
const OpenRecordActionContext = createContext<((key: RecordKey.Type) => void) | null>(null)
OpenRecordActionContext.displayName = 'OpenRecordActionContext'

/**
 * The action that opens the sheet of the record under a key, for a row or
 * a card of the plan. Throws when no `RecordSheetHost` is above it.
 */
const useOpenRecordAction = (): ((key: RecordKey.Type) => void) =>
  useContextOrThrow(OpenRecordActionContext)

export { OpenRecordActionContext, useOpenRecordAction }
