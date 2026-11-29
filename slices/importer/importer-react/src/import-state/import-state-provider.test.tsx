// oxlint-disable import/max-dependencies -- reads one hook of every step through probes
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { RecordChoice } from '@wildflowerhealthio/importer-core'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { DateTime, Option } from 'effect'
import { type JSX, type ReactNode, StrictMode, useContext } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { RECOGNIZED_HAR } from '../screen-fixtures.ts'
import { bundleTypes, clearRecorded, routingServer } from '../screen-server.test-helpers.ts'
import type { ImportMethods } from './import-methods.ts'
import { ImportMethodsContext } from './import-state-contexts.ts'
import { ImportStateProvider } from './import-state-provider.tsx'
import { ReviewStepsProvider } from './review-steps-provider.tsx'
import { useFilesRead } from './use-files-read.ts'
import { type ImportChoices, useImportChoices } from './use-import-choices.ts'
import { type ImportPhase, useImportPhase } from './use-import-phase.ts'
import { type ImportSettings, useImportSettings } from './use-import-settings.ts'
import { type PlanImport, usePlanImport } from './use-plan-import.ts'
import { type ReadPicks, useReadPicks } from './use-read-picks.ts'
import { type ResolvedPlan, useResolvedPlan } from './use-resolved-plan.ts'

/**
 * Covers what the screen tests cannot reach of the provider: a piece of
 * work is started once, whatever renders while it is in flight (here a
 * settings change while the write is held), so one Import sends one
 * transaction, the provider rendered under StrictMode, as the page is in
 * development; the methods are one object whatever the state; and a
 * reviewer's choice renders again what reads the resolved plan, and not
 * what reads the files read or the settings. Each test reads a capture
 * through the real runner over the screen tests' stub server.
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
    planImport: Option.none(),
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
  planImport: Option.Option<PlanImport>
}

let lastRead: Read

/** Reads the settings and the plan's import, which there are only while there is a review. */
const ReviewProbe = (): null => {
  lastRead.settings = Option.some(useImportSettings())
  lastRead.planImport = Option.some(usePlanImport())
  return null
}

/** Reads where the import is and how to read picks, and the review's steps while there is one. */
const PhaseProbe = (): JSX.Element | null => {
  const { phase } = useImportPhase()
  lastRead.phase = phase
  lastRead.read = useReadPicks()
  return phase === 'Reviewing' || phase === 'Importing' || phase === 'Imported' ? (
    <ReviewStepsProvider>
      <ReviewProbe />
    </ReviewStepsProvider>
  ) : null
}

/** What the probes last read while there is a review. */
const reviewRead = (): { readonly settings: ImportSettings; readonly planImport: PlanImport } => ({
  settings: Option.getOrThrow(lastRead.settings),
  planImport: Option.getOrThrow(lastRead.planImport),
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
      reviewRead().planImport.importPlan()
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

  it('should offer one methods object whatever the state, a read landing and a choice included', async () => {
    // Arrange — a probe holding every methods object it is given, rendered again at each phase
    const methodsGiven: ImportMethods[] = []
    const MethodsProbe = (): null => {
      methodsGiven.push(Option.getOrThrow(Option.fromNullable(useContext(ImportMethodsContext))))
      useImportPhase()
      return null
    }
    render(
      <QueryClientProvider client={queryClient}>
        <ImportStateProvider>
          <MethodsProbe />
          <PhaseProbe />
        </ImportStateProvider>
      </QueryClientProvider>
    )

    // Act
    act(() => {
      lastRead.read(capturePicks())
    })
    await waitFor(() => {
      expect(lastRead.phase).toBe('Reviewing')
    })
    act(() => {
      reviewRead().planImport.importPlan()
    })
    await waitFor(() => {
      expect(lastRead.phase).toBe('Imported')
    })

    // Assert — rendered again as the state moved on, and given one object every time
    expect({
      renderedAgain: methodsGiven.length > 1,
      objects: new Set(methodsGiven).size,
    }).toEqual({ renderedAgain: true, objects: 1 })
  })

  it('should render again what reads the resolved plan on a choice, and not what reads the files read or the settings, and a settings change not what reads the choices', async () => {
    // Arrange — one probe per step, each counting its renders, mounted once there is a review
    const renders = { plan: 0, filesRead: 0, settings: 0, choices: 0 }
    let resolvedPlan = Option.none<ResolvedPlan>()
    let choices = Option.none<ImportChoices>()
    let importSettings = Option.none<ImportSettings>()
    const PlanProbe = (): null => {
      resolvedPlan = Option.some(useResolvedPlan())
      renders.plan += 1
      return null
    }
    const FilesReadProbe = (): null => {
      useFilesRead()
      renders.filesRead += 1
      return null
    }
    const SettingsProbe = (): null => {
      importSettings = Option.some(useImportSettings())
      renders.settings += 1
      return null
    }
    const ChoicesProbe = (): null => {
      choices = Option.some(useImportChoices())
      renders.choices += 1
      return null
    }
    const StepProbes = (): JSX.Element | null =>
      useImportPhase().phase === 'Reviewing' ? (
        <ReviewStepsProvider>
          <PlanProbe />
          <FilesReadProbe />
          <SettingsProbe />
          <ChoicesProbe />
        </ReviewStepsProvider>
      ) : null
    render(
      <QueryClientProvider client={queryClient}>
        <ImportStateProvider>
          <PhaseProbe />
          <StepProbes />
        </ImportStateProvider>
      </QueryClientProvider>
    )
    act(() => {
      lastRead.read(capturePicks())
    })
    await waitFor(() => {
      expect(lastRead.phase).toBe('Reviewing')
    })
    const [firstRecord] = Option.getOrThrow(resolvedPlan).plan.records
    if (firstRecord === undefined) throw new Error('The capture read no record')
    const before = { ...renders }

    // Act — a choice, then a settings change
    act(() => {
      Option.getOrThrow(choices).choose([firstRecord.record.key], RecordChoice.DontAdd())
    })
    const afterChoice = { ...renders }
    act(() => {
      const { settings, applySettings } = Option.getOrThrow(importSettings)
      applySettings('lifelabs-pdf', {
        ...settings['lifelabs-pdf'],
        timeZone: DateTime.zoneUnsafeMakeNamed('America/Vancouver'),
      })
    })

    // Assert
    expect({
      choice: {
        plan: afterChoice.plan - before.plan,
        filesRead: afterChoice.filesRead - before.filesRead,
        settings: afterChoice.settings - before.settings,
      },
      settingsChange: {
        settings: renders.settings - afterChoice.settings,
        choices: renders.choices - afterChoice.choices,
      },
    }).toEqual({
      choice: { plan: 1, filesRead: 0, settings: 0 },
      settingsChange: { settings: 1, choices: 0 },
    })
  })
})
