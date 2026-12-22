import type { SmartRuntime } from '@wildflowerhealthio/fhir-r4-react/smart'
import { createContext } from 'react'

/**
 * The runtime of the in-browser demo the page has open, which `SmartAppRoot`
 * provides and `SmartHandshakeGate` renders the app over; `null` when the
 * page signs in to a server instead.
 */
const DemoRuntimeContext = createContext<SmartRuntime | null>(null)
DemoRuntimeContext.displayName = 'DemoRuntimeContext'

export { DemoRuntimeContext }
