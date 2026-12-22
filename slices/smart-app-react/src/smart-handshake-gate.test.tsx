import { cleanup, render, screen } from '@testing-library/react'
import { AuthorizationRejected } from '@wildflowerhealthio/authorization-core/smart-client'
import type * as FhirSmart from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  SmartHandshake,
  smartRuntimeFor,
  type SmartRuntime,
  useRunSmart,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { Effect } from 'effect'
import { StrictMode, useEffect, useState, type JSX } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { stubConnection } from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { type PendingConnection, PendingConnectionContext } from './pending-connection.ts'
import { SmartHandshakeGate } from './smart-handshake-gate.tsx'

// The handshake is the gate's one input: each test hands it a state, and reads
// back what the gate renders and what it carries to the app root.
const { handshakeMock, redirectToRootMock } = vi.hoisted(() => ({
  handshakeMock: vi.fn<(completing: PendingConnection['completing']) => SmartHandshake>(),
  redirectToRootMock:
    vi.fn<
      (handshake: SmartHandshake, appRootRedirectUri: string, launchErrorTag: string) => void
    >(),
}))
vi.mock('@wildflowerhealthio/fhir-r4-react/smart', async (importOriginal) => {
  const actual = await importOriginal<typeof FhirSmart>()
  return {
    ...actual,
    useSmartHandshake: handshakeMock,
    useRedirectToRootOnFailure: redirectToRootMock,
  }
})

afterEach(() => {
  cleanup()
  handshakeMock.mockReset()
  redirectToRootMock.mockReset()
})

/** The server a completed connection connects the app to. */
const connection = stubConnection()

/** The runtime a completed connection made, real, so a run over it answers. */
const runtimeOver = (): SmartRuntime => smartRuntimeFor(connection)

/** The connection the app root has under way, and what it is told once it completes. */
const pendingWith = (
  onConnected: PendingConnection['onConnected'] = vi.fn()
): PendingConnection => ({
  completing: Effect.never,
  launchErrorTag: 'DemoFailed',
  appRootRedirectUri: 'https://apps.example/app/',
  onConnected,
})

/** A child that runs one Effect over the runtime the gate provides, and shows its answer. */
function RunsOverTheRuntime(): JSX.Element {
  const runSmart = useRunSmart()
  const [answer, setAnswer] = useState('')
  useEffect(() => {
    void runSmart(Effect.succeed('ran over the runtime')).then(setAnswer)
  }, [runSmart])
  return <p>{answer}</p>
}

/** The gate under `pending`, its children naming the server of the runtime they were handed. */
const renderGate = (pending: PendingConnection = pendingWith(), strict = false): void => {
  render(
    <PendingConnectionContext value={pending}>
      <SmartHandshakeGate connecting={<p>Connecting…</p>}>
        {(runtime) => (
          <>
            <p>App over {runtime.connection.fhirBaseUrl}</p>
            <RunsOverTheRuntime />
          </>
        )}
      </SmartHandshakeGate>
    </PendingConnectionContext>,
    { wrapper: strict ? StrictMode : undefined }
  )
}

describe('SmartHandshakeGate', () => {
  it('should show the connecting element, not the app, while the connection completes', () => {
    handshakeMock.mockReturnValue(SmartHandshake.Connecting())

    renderGate()

    expect(screen.getByText('Connecting…')).toBeDefined()
    expect(screen.queryByText(/App over/)).toBeNull()
  })

  it('should render the app over the runtime the connection made, provided to the tree, once ready', async () => {
    handshakeMock.mockReturnValue(SmartHandshake.Ready({ runtime: runtimeOver() }))

    renderGate()

    expect(screen.getByText(`App over ${connection.fhirBaseUrl}`)).toBeDefined()
    expect(await screen.findByText('ran over the runtime')).toBeDefined()
  })

  it('should run the app over a live runtime under StrictMode’s remount', async () => {
    handshakeMock.mockReturnValue(SmartHandshake.Ready({ runtime: runtimeOver() }))

    renderGate(pendingWith(), true)

    expect(await screen.findByText('ran over the runtime')).toBeDefined()
  })

  it('should release the runtime, once, when it unmounts', async () => {
    const runtime = runtimeOver()
    const release = vi.spyOn(runtime, 'release')
    handshakeMock.mockReturnValue(SmartHandshake.Ready({ runtime }))
    renderGate()
    await screen.findByText('ran over the runtime')
    expect(release).not.toHaveBeenCalled()

    cleanup()

    expect(release).toHaveBeenCalledOnce()
  })

  it('should tell the root the server it connected to once ready', () => {
    const onConnected = vi.fn<PendingConnection['onConnected']>()
    handshakeMock.mockReturnValue(SmartHandshake.Ready({ runtime: runtimeOver() }))

    renderGate(pendingWith(onConnected))

    expect(onConnected).toHaveBeenCalledExactlyOnceWith(connection)
  })

  it('should complete the connection the root has under way', () => {
    const pending = pendingWith()
    handshakeMock.mockReturnValue(SmartHandshake.Connecting())

    renderGate(pending)

    expect(handshakeMock).toHaveBeenCalledWith(pending.completing)
  })

  it('should show a failed connection and carry it to the app root under its own tag, without the app', () => {
    const handshake = SmartHandshake.Failed({
      error: new AuthorizationRejected({ reason: 'code already redeemed' }),
    })
    handshakeMock.mockReturnValue(handshake)

    renderGate()

    expect(screen.getByText('code already redeemed')).toBeDefined()
    expect(screen.queryByText(/App over/)).toBeNull()
    expect(redirectToRootMock).toHaveBeenCalledWith(
      handshake,
      'https://apps.example/app/',
      'DemoFailed'
    )
  })
})
