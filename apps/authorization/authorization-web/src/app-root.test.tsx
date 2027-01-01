import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TELEMETRY_CONSENT_COPY } from '@wildflowerhealthio/branding-core'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { ConsentedEntryRoot } from './app-root.tsx'

// jsdom has no modal dialogs.
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function showModal(this: HTMLDialogElement) {
    this.open = true
  })
  HTMLDialogElement.prototype.close = vi.fn(function close(this: HTMLDialogElement) {
    this.open = false
  })
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

describe('ConsentedEntryRoot', () => {
  it('should show the loading screen while the boot redeems a sign-in, then the app', async () => {
    // Arrange — a boot that resolves only when the test says so.
    const { promise, resolve } = Promise.withResolvers<ReactNode>()
    render(<ConsentedEntryRoot bootApp={() => promise} />)

    // Act
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: TELEMETRY_CONSENT_COPY.continueLabel }))
    })

    // Assert
    expect(screen.getByText('Loading…')).toBeTruthy()
    await act(async () => {
      resolve(<p>the app</p>)
    })
    expect(screen.getByText('the app')).toBeTruthy()
    expect(screen.queryByText('Loading…')).toBeNull()
  })
})
