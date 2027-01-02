import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { APP_DESCRIPTIONS, TELEMETRY_CONSENT_COPY } from '@wildflowerhealthio/branding-core'
import { writeConsent } from '@wildflowerhealthio/telemetry-core'
import type * as TelemetryWeb from '@wildflowerhealthio/telemetry-web'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { AppRoot } from './app-root.tsx'
import { openedPageWith } from './opened-page.test-helpers.ts'
import { chosenLiftersStarting } from './session-page.test-helpers.ts'
import type { PageServices } from './session-page.tsx'

// The build variable this app's DSN comes from, set before `config.ts` reads it.
const { SENTRY_DSN } = vi.hoisted(() => {
  const dsn = 'https://key@sentry.example/7'
  vi.stubEnv('VITE_SENTRY_DSN_WATCH_LIFTS_WEB', dsn)
  return { SENTRY_DSN: dsn }
})

// Starting telemetry is stubbed at the module boundary, so the test reads back
// which project and tags the root hands it.
const { initConsentedTelemetryMock } = vi.hoisted(() => ({
  initConsentedTelemetryMock: vi.fn<typeof TelemetryWeb.initConsentedTelemetry>(() => false),
}))
vi.mock('@wildflowerhealthio/telemetry-web', async (importOriginal) => ({
  ...(await importOriginal<typeof TelemetryWeb>()),
  initConsentedTelemetry: initConsentedTelemetryMock,
}))

// The shell's own behaviour (the branches, the latch, the shared client, the
// launch-failure banner) is covered by `smart-app-react`'s
// `smart-app-root.test.tsx`, the consent gate included; this pins that the app
// mounts it as itself, reporting to its own Sentry project, where a sign-in's
// return lands, and that the weights table stays one press away.
// The mock keeps what the app is told to report a save under way to.
const { reportedTo } = vi.hoisted(() => ({
  reportedTo: { onSaveUnderWayChange: (_isSaveUnderWay: boolean): void => undefined },
}))
vi.mock('./app.tsx', () => ({
  App: ({
    onSaveUnderWayChange,
  }: {
    readonly onSaveUnderWayChange: (isSaveUnderWay: boolean) => void
  }) => {
    reportedTo.onSaveUnderWayChange = onSaveUnderWayChange
    return <div data-testid="app" />
  },
}))

const page: PageServices = {
  openedPage: openedPageWith(),
  chosenLifters: chosenLiftersStarting([]),
  navigate: (): void => undefined,
}

beforeEach(() => {
  // A returning visitor's answer, so the page is past the consent dialog.
  writeConsent(window.localStorage, {
    version: TELEMETRY_CONSENT_COPY.version,
    crashReports: true,
    performance: false,
    decidedAt: '2026-09-29T12:00:00.000Z',
  })
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  initConsentedTelemetryMock.mockClear()
})

describe('AppRoot', { timeout: 30_000 }, () => {
  it('should mount the shell as WatchLifts when not signed in', () => {
    // Arrange / Act
    render(<AppRoot page={page} search="" />)

    // Assert — the landing introduces this app, not another
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      APP_DESCRIPTIONS.watchLifts.name
    )
    expect(screen.queryByTestId('app')).toBeNull()
  })

  it('should mount the app when a sign-in comes back', () => {
    // Arrange / Act
    render(<AppRoot page={page} search="?code=abc&state=xyz" />)

    // Assert
    expect(screen.getByTestId('app')).toBeDefined()
  })

  it('should start telemetry with this app’s own DSN and name', () => {
    // Arrange / Act
    render(<AppRoot page={page} search="" />)

    // Assert
    expect(initConsentedTelemetryMock).toHaveBeenCalledTimes(1)
    const [{ config, tags }] = initConsentedTelemetryMock.mock.calls[0]
    expect(config.sentry.dsn).toBe(SENTRY_DSN)
    expect(tags.app).toBe('watch-lifts-web')
  })

  it('should keep the weights table one press away, filled with the names and weights the page was opened with', async () => {
    // Arrange
    const user = userEvent.setup()
    render(<AppRoot page={page} search="?code=abc&state=xyz" />)

    // Act
    await user.click(screen.getByRole('button', { name: 'Type the weights instead' }))

    // Assert — the table, over the signed-in app it leaves mounted
    expect(
      screen.getByRole<HTMLInputElement>('textbox', { name: "Curie's Deadlift weight, lbs" }).value
    ).toBe('205')
    expect(screen.getByTestId('app')).toBeDefined()

    // Act
    await user.click(
      screen.getByRole('button', { name: "Send today's plan from Strength instead" })
    )

    // Assert
    expect(screen.queryByRole('textbox', { name: "Curie's Deadlift weight, lbs" })).toBeNull()
  })

  it('should not open the weights table while a save on the signed-in page is under way', () => {
    // Arrange
    render(<AppRoot page={page} search="?code=abc&state=xyz" />)
    const saving = 'A workout is being saved. Typing the weights waits until it is done.'

    // Act
    act(() => {
      reportedTo.onSaveUnderWayChange(true)
    })

    // Assert — said above the switch, which can't be pressed
    expect(screen.getByRole('status').textContent).toBe(saving)
    expect(screen.getByRole('button', { name: 'Type the weights instead' })).toHaveProperty(
      'disabled',
      true
    )

    // Act
    act(() => {
      reportedTo.onSaveUnderWayChange(false)
    })

    // Assert
    expect(screen.queryByText(saving)).toBeNull()
    expect(screen.getByRole('button', { name: 'Type the weights instead' })).toHaveProperty(
      'disabled',
      false
    )
  })
})
