import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { DateTime, Option } from 'effect'
import { type JSX, type ReactNode, StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { RECOGNIZED_HAR } from '../screen-fixtures.ts'
import { bundleTypes, clearRecorded, routingServer } from '../screen-server.test-helpers.ts'
import { ImportStateProvider } from './import-state-provider.tsx'
import { type ReadPicks, useReadPicks } from './use-files-read.ts'
import { type ImportPhase, useImportPhase } from './use-import-phase.ts'
import { type ImportSettings, useImportSettings } from './use-import-settings.ts'
import { type ImportWriting, useImportWriting } from './use-import-writing.ts'

/**
 * Covers what the screen tests cannot reach of the provider: a piece of
 * work is started once, whatever renders while it is in flight (here a
 * settings change while the write is held), so one Import sends one
 * transaction. The provider is rendered under StrictMode, as the page is in
 * development.
 */

vi.mock('@wildflowerhealthio/fhir-r4-react', async (importOriginal) => {
  const actual = await importOriginal<typeof FhirR4React>()
  return { ...actual, useRunAuthed: (): RunSmart => currentRunAuthed }
})

let currentRunAuthed: RunSmart
let queryClient: QueryClient

/** `TextEncoder` with bytes of the test's own realm, as the screen tests stub it. */
const AmbientTextEncoder = globalThis.TextEncoder
class RealmSafeTextEncoder extends AmbientTextEncoder {
  override encode(input?: string): Uint8Array<ArrayBuffer> {
    return new Uint8Array(super.encode(input))
  }
}

beforeEach(() => {
  lastRead = {
    phase: 'ChoosingFiles',
    read: () => {},
    settings: Option.none(),
    writing: Option.none(),
  }
  clearRecorded()
  currentRunAuthed = routingServer({})
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.stubGlobal('TextEncoder', RealmSafeTextEncoder)
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.unstubAllGlobals()
})

/** The provider under StrictMode, over the query client. */
const StrictProvider = ({ children }: { readonly children: ReactNode }): JSX.Element => (
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ImportStateProvider>{children}</ImportStateProvider>
    </QueryClientProvider>
  </StrictMode>
)

/** What the probes last read off the hooks. */
interface Read {
  phase: ImportPhase['phase']
  read: ReadPicks
  settings: Option.Option<ImportSettings>
  writing: Option.Option<ImportWriting>
}

let lastRead: Read

/** Reads the settings and the writing, which there are only while there is a review. */
const ReviewProbe = (): null => {
  lastRead.settings = Option.some(useImportSettings())
  lastRead.writing = Option.some(useImportWriting())
  return null
}

/** Reads where the import is and how to read picks, and the review's steps while there is one. */
const PhaseProbe = (): JSX.Element | null => {
  const { phase } = useImportPhase()
  lastRead.phase = phase
  lastRead.read = useReadPicks()
  return phase === 'Reviewing' || phase === 'Importing' || phase === 'Imported' ? (
    <ReviewProbe />
  ) : null
}

/** What the probes last read while there is a review. */
const reviewRead = (): { readonly settings: ImportSettings; readonly writing: ImportWriting } => ({
  settings: Option.getOrThrow(lastRead.settings),
  writing: Option.getOrThrow(lastRead.writing),
})

/** The picks the tests read: one recognised capture. */
const capturePicks = (): readonly PickedFile.NamedBytes[] => [
  { fileName: 'portal-session.har', bytes: new TextEncoder().encode(RECOGNIZED_HAR) },
]

describe('ImportStateProvider', () => {
  it('should send one transaction for one import asked, a re-render while it is in flight included', async () => {
    // Arrange — the server holds the transaction until released
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    currentRunAuthed = routingServer({ transactionsHeldUntil: held })
    render(
      <StrictProvider>
        <PhaseProbe />
      </StrictProvider>
    )
    act(() => {
      lastRead.read(capturePicks())
    })
    await waitFor(() => {
      expect(lastRead.phase).toBe('Reviewing')
    })

    // Act
    act(() => {
      reviewRead().writing.importPlan()
    })
    act(() => {
      const { settings, applySettings } = reviewRead().settings
      applySettings('lifelabs-pdf', {
        ...settings['lifelabs-pdf'],
        timeZone: DateTime.zoneUnsafeMakeNamed('America/Vancouver'),
      })
    })
    release()
    await waitFor(() => {
      expect(lastRead.phase).toBe('Imported')
    })

    // Assert
    expect(bundleTypes().filter((type) => type === 'transaction')).toEqual(['transaction'])
  })
})
