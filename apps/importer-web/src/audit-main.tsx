// Design-audit harness (untracked): the real Importer page over a stub FHIR
// server held in this page. `window.importerAudit` configures it before load.
import { createRoot } from 'react-dom/client'
import '@wildflowerhealthio/react-tundraish/styles'

import { QueryClientProvider } from '@tanstack/react-query'
import { createBrowserHistory } from '@tanstack/react-router'
import { BrandBar } from '@wildflowerhealthio/branding-react'
import {
  buildSmartQueryClient,
  buildSmartRouterContext,
  SmartRuntimeContext,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { addOsColorSchemeListener } from '@wildflowerhealthio/react-tundraish'

import { ImporterApp } from './app.tsx'
import { routingServer } from './audit-server.ts'
import styles from './app.module.css'

interface AuditConfig {
  stored?: unknown[]
  failWriteMatching?: string
  holdTransactions?: boolean
  holdSearches?: boolean
  held?: () => unknown[]
  releaseTransactions?: () => void
}
declare global {
  interface Window {
    importerAudit?: AuditConfig
  }
}
const config: AuditConfig = (window.importerAudit ??= {})

addOsColorSchemeListener()

let release = (): void => {}
const heldUntil = new Promise<void>((resolve) => {
  release = resolve
})
config.releaseTransactions = release

const writtenThisPage: unknown[] = []
const runtime = routingServer({
  stored: config.stored ?? [],
  ...(config.failWriteMatching !== undefined
    ? { failWrite: ({ url }) => url.includes(config.failWriteMatching ?? '\u0000') }
    : {}),
  ...(config.holdTransactions === true ? { transactionsHeldUntil: heldUntil } : {}),
  ...(config.holdSearches === true ? { searchesHeldUntil: new Promise<void>(() => {}) } : {}),
  onStore: (wire) => writtenThisPage.push(wire),
})
config.held = () => writtenThisPage

const queryClient = buildSmartQueryClient()
window.history.replaceState(null, '', '/import')
const page = { history: createBrowserHistory(), basepath: '/' }
const context = buildSmartRouterContext(runtime, queryClient)

const root = document.getElementById('root')
if (root !== null) {
  createRoot(root).render(
    <QueryClientProvider client={queryClient}>
      <BrandBar />
      <main className={styles['app']}>
        <SmartRuntimeContext value={runtime}>
          <ImporterApp page={page} context={context} />
        </SmartRuntimeContext>
      </main>
    </QueryClientProvider>
  )
}
