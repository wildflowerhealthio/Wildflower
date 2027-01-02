import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { type JSX, StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vite-plus/test'

import {
  type DiscoveredSmartServer,
  ResponseIssuerUnbound,
  RetainedRequestUnusable,
} from '@wildflowerhealthio/authorization-core/smart-client'
import type * as Smart from '@wildflowerhealthio/fhir-r4-react/smart'
import { SmartSupport } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  DEFAULT_SERVER_PRESET_GROUPS,
  DEFAULT_SERVER_PRESETS,
  serverPresetGroupsFor,
} from '@wildflowerhealthio/smart-app-core'
import { Effect, Option } from 'effect'
import { ConnectMenu, type ConnectMenuProps } from './connect-menu.tsx'
import { ConnectProvider } from './connect-provider.tsx'
import { IN_PROCESS_SERVER_PRESET_GROUPS } from './in-process-servers.ts'

// Stub only the launch seam; keep the real `normalizeServerUrl` so the
// validation path under test is the production one, not a mock.
const redirectToSignInMock = vi.hoisted(() => vi.fn())

vi.mock('@wildflowerhealthio/fhir-r4-react/smart', async (importOriginal) => {
  const actual = await importOriginal<typeof Smart>()
  return { ...actual, redirectToSignIn: redirectToSignInMock }
})

const PROPS = {
  target: 'fhir-r4',
  clientId: '9769f8b274370708d0d3ebb2e3e59b7c',
  scope: 'launch openid fhirUser',
  redirectUri: 'https://app.example/',
} as const

const LOOPBACK_ORIGIN = 'http://127.0.0.1:8123'

// The launcher's sign-in, which the menu hands every pick to. Default: the page
// is leaving for the authorization server, so there is nothing to show.
const connectMock = vi.fn<(url: string) => Promise<string | undefined>>()

/** The menu as a Wildflower landing renders it: under the page's provider. */
const WildflowerMenu = ({
  signInOnArrivalTo,
  ...menu
}: Omit<Extract<ConnectMenuProps, { target: 'wildflower' }>, 'target'> & {
  readonly signInOnArrivalTo?: string
}): JSX.Element => (
  <ConnectProvider connect={connectMock} signInOnArrivalTo={signInOnArrivalTo}>
    <ConnectMenu target="wildflower" {...menu} />
  </ConnectProvider>
)

/** What a probe of a SMART server discovered, which the menu only forwards. */
const DISCOVERED: DiscoveredSmartServer = {
  smartServer: { _tag: 'PlainSmartServer', fhirBaseUrl: 'https://ehr.example/fhir' },
  endpoints: {
    authorizationEndpoint: 'https://ehr.example/authorize',
    tokenEndpoint: 'https://ehr.example/token',
  },
  responseIssuer: ResponseIssuerUnbound.make({}),
  managementEndpoint: Option.none(),
  wildflowerAuthorizationApi: Option.none(),
}

const RELAY_GROUP_NAME = 'Official Wildflower Relay'

const RELAY_NAME_LABEL = 'Official Wildflower Relay Name'

const SMART_HEALTH_IT_GROUP_NAME = 'Smart Health IT Demo Server'

/** The demo server's first preset: the same label and URL under either target. */
const DEMO_PRESET = DEFAULT_SERVER_PRESETS[0] ?? {
  label: 'missing demo preset',
  url: 'https://missing.example',
}

beforeEach(() => {
  vi.clearAllMocks()
  // Default: the SMART path, which in production redirects the page away.
  redirectToSignInMock.mockReturnValue(
    Effect.succeed(SmartSupport.Smart({ discovered: DISCOVERED }))
  )
  connectMock.mockResolvedValue(undefined)
})

afterEach(() => {
  cleanup()
})

/**
 * The names of the menu's server groups and forms, top to bottom. A selector,
 * not a role query: the preset groups are regions and the entries are forms,
 * and one query in document order is what shows their interleaving.
 */
const groupNames = (): readonly (string | null)[] =>
  Array.from(document.querySelectorAll('section[aria-label], form[aria-label]'), (group) =>
    group.getAttribute('aria-label')
  )

/** The relay form, where a relay name is entered. */
const relayForm = (): HTMLElement => screen.getByRole('form', { name: RELAY_GROUP_NAME })

/** The demo server's first preset button: the pick the tests make when any pick will do. */
const demoPresetButton = (): HTMLElement =>
  within(screen.getByRole('region', { name: SMART_HEALTH_IT_GROUP_NAME })).getByRole('button', {
    name: DEMO_PRESET.label,
  })

/** Type `relayName` into the relay group and submit it. */
const connectToRelayName = async (
  user: ReturnType<typeof userEvent.setup>,
  relayName: string
): Promise<void> => {
  const relay = within(relayForm())
  await user.type(relay.getByLabelText(RELAY_NAME_LABEL), relayName)
  await user.click(relay.getByRole('button', { name: 'Connect' }))
}

/** Submit `url` through the free entry `formName`, whose field is `fieldLabel`. */
const enterFreeUrl = async (
  user: ReturnType<typeof userEvent.setup>,
  formName: string,
  fieldLabel: string,
  url: string
): Promise<void> => {
  const freeEntry = within(screen.getByRole('form', { name: formName }))
  await user.type(freeEntry.getByLabelText(fieldLabel), url)
  await user.click(freeEntry.getByRole('button', { name: 'Connect' }))
}

/** Submit the loopback server through the `wildflower` menu's free entry. */
const connectToLoopback = (user: ReturnType<typeof userEvent.setup>): Promise<void> =>
  enterFreeUrl(user, 'Another Wildflower server', 'Server URL', LOOPBACK_ORIGIN)

describe('ConnectMenu', () => {
  it('renders one button per preset, under its server group, and launches against the picked preset URL', async () => {
    const user = userEvent.setup()
    render(<ConnectMenu {...PROPS} />)

    // Every default group is a region labelled with the server's name that
    // shows the server's address and holds a button per preset. Assertions derive from the presets
    // themselves, so editing the list never silently outdates this test.
    for (const group of DEFAULT_SERVER_PRESET_GROUPS) {
      const region = within(screen.getByRole('region', { name: group.name }))
      expect(region.getByText(group.address)).toBeDefined()
      for (const preset of group.presets) {
        expect(region.getByRole('button', { name: preset.label })).toBeDefined()
      }
    }

    // Act — pick a preset and launch against exactly its URL.
    const picked = DEFAULT_SERVER_PRESETS.at(1)
    if (picked === undefined) throw new Error('expected a second default preset to click')
    await user.click(screen.getByRole('button', { name: picked.label }))

    // Assert — the picked preset's URL is the iss, with the app's client/scope.
    expect(redirectToSignInMock).toHaveBeenCalledTimes(1)
    expect(redirectToSignInMock).toHaveBeenCalledWith(
      {
        fhirBaseUrl: picked.url,
        clientId: '9769f8b274370708d0d3ebb2e3e59b7c',
        scope: 'launch openid fhirUser',
        redirectUri: 'https://app.example/',
      },
      undefined
    )
  })

  it.each([
    ['fhir-r4', <ConnectMenu key="fhir-r4" {...PROPS} />, 'Another FHIR R4 server'],
    ['wildflower', <WildflowerMenu key="wildflower" />, 'Another Wildflower server'],
  ])(
    'lists the relay entry, then the presets, then free entry (%s)',
    (_target, menu, freeEntryName) => {
      render(menu)

      expect(groupNames()).toEqual([RELAY_GROUP_NAME, SMART_HEALTH_IT_GROUP_NAME, freeEntryName])
    }
  )

  it('leads with the relay entry before custom presets', () => {
    const [smartHealthIt] = DEFAULT_SERVER_PRESET_GROUPS
    if (smartHealthIt === undefined) throw new Error('expected the demo default group')
    const second = { ...smartHealthIt, name: 'Second Server' }
    render(<ConnectMenu {...PROPS} presetGroups={[smartHealthIt, second]} />)

    expect(groupNames()).toEqual([
      RELAY_GROUP_NAME,
      SMART_HEALTH_IT_GROUP_NAME,
      'Second Server',
      'Another FHIR R4 server',
    ])
  })

  it('shows only the relay entry and free entry when there are no custom presets at all', () => {
    render(<ConnectMenu {...PROPS} presetGroups={[]} />)

    expect(groupNames()).toEqual([RELAY_GROUP_NAME, 'Another FHIR R4 server'])
  })

  it('launches against the normalized form of a valid free-entry URL', async () => {
    const user = userEvent.setup()
    render(<ConnectMenu {...PROPS} />)

    // A trailing slash the normalizer strips — the launch must see the canonical form.
    const freeEntry = within(screen.getByRole('form', { name: 'Another FHIR R4 server' }))
    await user.type(freeEntry.getByLabelText('FHIR base URL'), 'https://example.org/fhir/')
    await user.click(freeEntry.getByRole('button', { name: 'Connect' }))

    expect(redirectToSignInMock).toHaveBeenCalledTimes(1)
    expect(redirectToSignInMock).toHaveBeenCalledWith(
      expect.objectContaining({ fhirBaseUrl: 'https://example.org/fhir' }),
      undefined
    )
  })

  it('shows a validation message and does not launch on an invalid free entry', async () => {
    const user = userEvent.setup()
    render(<ConnectMenu {...PROPS} />)

    // A value the text input accepts but `normalizeServerUrl` rejects (no scheme).
    const freeEntry = within(screen.getByRole('form', { name: 'Another FHIR R4 server' }))
    await user.type(freeEntry.getByLabelText('FHIR base URL'), 'not-a-real-url')
    await user.click(freeEntry.getByRole('button', { name: 'Connect' }))

    // Beside the form it is about, not in the banner at the foot of the menu.
    expect(freeEntry.getByText(/valid http\(s\) FHIR base URL/i)).toBeDefined()
    expect(redirectToSignInMock).not.toHaveBeenCalled()
  })

  it('surfaces an unreachable probe as an error banner, still allowing a retry', async () => {
    redirectToSignInMock.mockReturnValue(
      Effect.succeed(SmartSupport.Unreachable({ reason: 'Failed to fetch' }))
    )
    const user = userEvent.setup()
    render(<ConnectMenu {...PROPS} />)

    await user.click(demoPresetButton())

    await waitFor(() => {
      expect(screen.getByText(`Could not reach ${DEMO_PRESET.url}`, { exact: false })).toBeDefined()
    })
    // The menu is still there — the launch was attempted, and a retry is possible.
    expect(redirectToSignInMock).toHaveBeenCalledTimes(1)
    expect(demoPresetButton().hasAttribute('disabled')).toBe(false)
  })

  it('surfaces an unusable configuration as an error banner with its reason, still allowing a retry', async () => {
    const reason =
      'The server’s SMART configuration does not advertise a usable authorization_endpoint ' +
      'and token_endpoint over https (or loopback).'
    redirectToSignInMock.mockReturnValue(Effect.succeed(SmartSupport.Unusable({ reason })))
    const user = userEvent.setup()
    render(<ConnectMenu {...PROPS} />)

    await user.click(demoPresetButton())

    await waitFor(() => {
      expect(
        screen.getByText(`Cannot sign in to ${DEMO_PRESET.url}. ${reason}`, { exact: false })
      ).toBeDefined()
    })
    expect(demoPresetButton().hasAttribute('disabled')).toBe(false)
  })

  it('surfaces a launch refused for its authorize URL as an error banner, still allowing a retry', async () => {
    const refusal =
      'The server’s authorization endpoint is not one this app will go to. ' +
      'It carries a user name or password.'
    redirectToSignInMock.mockReturnValue(
      Effect.fail(new RetainedRequestUnusable({ reason: refusal }))
    )
    const user = userEvent.setup()
    render(<ConnectMenu {...PROPS} />)

    await user.click(demoPresetButton())

    await waitFor(() => {
      expect(screen.getByText(refusal, { exact: false })).toBeDefined()
    })
    expect(demoPresetButton().hasAttribute('disabled')).toBe(false)
  })

  it('launches against a relay name’s origin, its FHIR base, trimmed and lower-cased', async () => {
    const user = userEvent.setup()
    render(<ConnectMenu {...PROPS} />)

    await connectToRelayName(user, '  Banting-Lab ')

    expect(redirectToSignInMock).toHaveBeenCalledTimes(1)
    expect(redirectToSignInMock).toHaveBeenCalledWith(
      expect.objectContaining({ fhirBaseUrl: 'https://banting-lab.relay.wildflowerhealth.io' }),
      undefined
    )
  })

  it.each(['', '-banting', 'medication.banting', 'banting/evil.example', 'evil.example@banting'])(
    'shows a validation message and does not launch on the relay name %j',
    async (relayName) => {
      const user = userEvent.setup()
      render(<ConnectMenu {...PROPS} />)

      // `user.type` rejects an empty string, so the empty case only submits.
      if (relayName === '') {
        await user.click(within(relayForm()).getByRole('button', { name: 'Connect' }))
      } else {
        await connectToRelayName(user, relayName)
      }

      expect(within(relayForm()).getByText(/Enter your server's relay name/)).toBeDefined()
      expect(redirectToSignInMock).not.toHaveBeenCalled()
    }
  )

  it('names the relay name field, with a URL keyboard', () => {
    render(<ConnectMenu {...PROPS} />)

    const field = within(relayForm()).getByRole('textbox', { name: RELAY_NAME_LABEL })
    expect(field.getAttribute('inputmode')).toBe('url')
  })

  it('says under the relay name field where the named server is found', () => {
    render(<ConnectMenu {...PROPS} />)

    expect(
      within(relayForm()).getByText(
        'This server is found at https://[Name].relay.wildflowerhealth.io'
      )
    ).toBeDefined()
  })

  it('shows no server notice on the SMART app menu', () => {
    render(<ConnectMenu {...PROPS} />)

    expect(screen.queryByText(/Wildflower specific features/)).toBeNull()
  })
})

describe('ConnectMenu, signing in to a Wildflower server', () => {
  it('signs in to a relay name’s origin', async () => {
    const user = userEvent.setup()
    render(<WildflowerMenu />)

    await connectToRelayName(user, 'banting')

    expect(connectMock).toHaveBeenCalledWith('https://banting.relay.wildflowerhealth.io')
    expect(redirectToSignInMock).not.toHaveBeenCalled()
  })

  it('signs in to the demo server at its FHIR base, under its notice', async () => {
    const user = userEvent.setup()
    render(<WildflowerMenu />)

    const demo = screen.getByRole('region', { name: 'Smart Health IT Demo Server' })
    expect(
      within(demo).getByText(
        "Wildflower specific features won't be available, but app launching should work."
      )
    ).toBeDefined()

    const [picked] = serverPresetGroupsFor('wildflower')[0]?.presets ?? []
    if (picked === undefined) throw new Error('expected a demo server preset to click')
    await user.click(within(demo).getByRole('button', { name: picked.label }))

    expect(connectMock).toHaveBeenCalledWith(picked.url)
  })

  it.each(IN_PROCESS_SERVER_PRESET_GROUPS)(
    'offers the servers inside the page before the ones on the network when given them, and signs in to $name',
    async (group) => {
      const user = userEvent.setup()
      render(
        <WildflowerMenu
          presetGroups={[
            ...IN_PROCESS_SERVER_PRESET_GROUPS,
            ...serverPresetGroupsFor('wildflower'),
          ]}
        />
      )

      expect(groupNames()).toEqual([
        RELAY_GROUP_NAME,
        'Demo in this browser',
        'Empty server in this browser',
        SMART_HEALTH_IT_GROUP_NAME,
        'Another Wildflower server',
      ])

      await user.click(within(screen.getByRole('region', { name: group.name })).getByRole('button'))

      expect(connectMock.mock.calls).toEqual([[group.address]])
    }
  )

  it('offers no demo server to a caller that passes no preset groups', () => {
    render(<WildflowerMenu presetGroups={[]} />)

    expect(screen.queryByRole('region', { name: 'Smart Health IT Demo Server' })).toBeNull()
    expect(screen.getByRole('form', { name: 'Another Wildflower server' })).toBeDefined()
  })

  it('signs in to the normalized form of a free-entry URL', async () => {
    const user = userEvent.setup()
    render(<WildflowerMenu />)

    const freeEntry = within(screen.getByRole('form', { name: 'Another Wildflower server' }))
    await user.type(freeEntry.getByLabelText('Server URL'), 'https://my-server.example.com/')
    await user.click(freeEntry.getByRole('button', { name: 'Connect' }))

    expect(connectMock).toHaveBeenCalledWith('https://my-server.example.com')
  })

  it('shows a validation message worded for a server URL on an invalid free entry', async () => {
    const user = userEvent.setup()
    render(<WildflowerMenu />)

    const freeEntry = within(screen.getByRole('form', { name: 'Another Wildflower server' }))
    await user.type(freeEntry.getByLabelText('Server URL'), 'not-a-real-url')
    await user.click(freeEntry.getByRole('button', { name: 'Connect' }))

    expect(freeEntry.getByText(/valid http\(s\) server URL/i)).toBeDefined()
    expect(connectMock).not.toHaveBeenCalled()
  })

  it('does not sign in to an invalid relay name', async () => {
    const user = userEvent.setup()
    render(<WildflowerMenu />)

    await connectToRelayName(user, 'banting/evil.example')

    expect(within(relayForm()).getByText(/Enter your server's relay name/)).toBeDefined()
    expect(connectMock).not.toHaveBeenCalled()
  })

  it('clears a relay name’s validation message once a valid one connects', async () => {
    const user = userEvent.setup()
    render(<WildflowerMenu />)

    await connectToRelayName(user, '-banting')
    expect(within(relayForm()).queryByText(/Enter your server's relay name/)).not.toBeNull()

    await user.clear(within(relayForm()).getByLabelText(RELAY_NAME_LABEL))
    await connectToRelayName(user, 'banting')

    expect(within(relayForm()).queryByText(/Enter your server's relay name/)).toBeNull()
    expect(connectMock).toHaveBeenCalledTimes(1)
    expect(connectMock).toHaveBeenCalledWith('https://banting.relay.wildflowerhealth.io')
  })

  it('shows the problem the sign-in reports, with the menu re-enabled for a retry', async () => {
    connectMock.mockResolvedValue('This server does not allow sign-in from this page.')
    const user = userEvent.setup()
    render(<WildflowerMenu />)

    await user.click(demoPresetButton())

    await waitFor(() => {
      expect(screen.getByText('This server does not allow sign-in from this page.')).toBeDefined()
    })
    expect(demoPresetButton().hasAttribute('disabled')).toBe(false)
  })

  it('shows the message of a sign-in that throws instead of rejecting, re-enabled for a retry', async () => {
    connectMock.mockImplementation(() => {
      throw new Error('connect threw')
    })
    const user = userEvent.setup()
    render(<WildflowerMenu />)

    await user.click(demoPresetButton())

    await waitFor(() => {
      expect(screen.getByText('connect threw')).toBeDefined()
    })
    expect(demoPresetButton().hasAttribute('disabled')).toBe(false)
  })

  it('shows a rejected sign-in’s message', async () => {
    connectMock.mockRejectedValue(new Error('discovery failed'))
    const user = userEvent.setup()
    render(<WildflowerMenu />)

    await user.click(demoPresetButton())

    await waitFor(() => {
      expect(screen.getByText('discovery failed')).toBeDefined()
    })
  })

  it('stays disabled once the sign-in is leaving the page, so a second click cannot start another', async () => {
    const user = userEvent.setup()
    render(<WildflowerMenu />)

    await user.click(demoPresetButton())
    // Let the sign-in settle, and the menu handle its `undefined`, before looking.
    await act(async () => {
      await connectMock.mock.results[0]?.value
    })

    expect(demoPresetButton().hasAttribute('disabled')).toBe(true)
    expect(connectMock).toHaveBeenCalledTimes(1)
  })

  it('comes back usable when the browser restores the page from its back-forward cache', async () => {
    const user = userEvent.setup()
    render(<WildflowerMenu />)
    await user.click(demoPresetButton())
    await act(async () => {
      await connectMock.mock.results[0]?.value
    })

    // An ordinary `pageshow` (a fresh load) is not a restore: still leaving.
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }))
    })
    expect(demoPresetButton().hasAttribute('disabled')).toBe(true)

    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
    expect(demoPresetButton().hasAttribute('disabled')).toBe(false)
  })
})

describe('ConnectMenu, what the page arrived with', () => {
  const CHOSEN = { url: 'https://banting.relay.wildflowerhealth.io' }

  /** The chosen server's "Sign in to …" button, whatever it reads right now. */
  const chosenServerButton = (): HTMLElement =>
    screen.getByRole('button', { name: /^(Sign in to |Taking you to sign in)/ })

  /** Make the browser's own record of this page's load say it was a `type`, of the address `name`. */
  const browserRecordsPageLoadAs = (
    type: NavigationTimingType,
    name = window.location.href
  ): void => {
    const pageLoad = {
      name,
      entryType: 'navigation',
      startTime: 0,
      duration: 0,
      toJSON: () => ({}),
      type,
    }
    const pageLoadsRead = vi.spyOn(performance, 'getEntriesByType').mockReturnValue([pageLoad])
    onTestFinished(() => {
      pageLoadsRead.mockRestore()
    })
  }

  it('shows a SMART app’s arrival problem until a pick starts another launch', async () => {
    const user = userEvent.setup()
    render(<ConnectMenu {...PROPS} arrivalProblem={new Error('Failed to fetch')} />)

    expect(screen.getByRole('alert').textContent).toContain('Failed to fetch')

    await user.click(demoPresetButton())

    expect(screen.queryByText(/Failed to fetch/)).toBeNull()
  })

  it('shows a Wildflower arrival problem until a pick starts another sign-in', async () => {
    const user = userEvent.setup()
    render(<WildflowerMenu arrivalProblem="The token request was rejected." />)

    expect(screen.getByText('The token request was rejected.')).toBeDefined()

    await user.click(demoPresetButton())

    expect(screen.queryByText('The token request was rejected.')).toBeNull()
  })

  it('signs in to the chosen server from its row, through the same connect', async () => {
    const user = userEvent.setup()
    render(<WildflowerMenu chosenServer={CHOSEN} />)

    await user.click(screen.getByRole('button', { name: `Sign in to ${CHOSEN.url}` }))

    expect(connectMock).toHaveBeenCalledWith(CHOSEN.url)
    expect(chosenServerButton().textContent).toBe('Taking you to sign in…')
  })

  it('shows why the chosen server cannot be reached, with its row disabled', () => {
    render(
      <WildflowerMenu chosenServer={{ ...CHOSEN, blockedReason: 'The browser will block it.' }} />
    )

    expect(screen.getByText('The browser will block it.')).toBeDefined()
    expect(chosenServerButton().hasAttribute('disabled')).toBe(true)
  })

  it('shows a failed sign-in to the chosen server beside its row, once', async () => {
    connectMock.mockResolvedValue('Could not reach the server.')
    const user = userEvent.setup()
    render(<WildflowerMenu chosenServer={CHOSEN} />)

    await user.click(chosenServerButton())

    await waitFor(() => {
      expect(screen.getAllByText('Could not reach the server.')).toHaveLength(1)
    })
    // Beside the row: the first thing after the heading, ahead of every group.
    const [firstAlert] = screen.getAllByRole('alert')
    expect(
      firstAlert?.compareDocumentPosition(demoPresetButton()) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(chosenServerButton().hasAttribute('disabled')).toBe(false)
  })

  it('disables the chosen server’s row while any connect is in flight', async () => {
    const user = userEvent.setup()
    render(<WildflowerMenu chosenServer={CHOSEN} />)

    await user.click(demoPresetButton())

    expect(chosenServerButton().hasAttribute('disabled')).toBe(true)
    // The row names its own server: the connect in flight is the pick's.
    expect(chosenServerButton().textContent).toBe(`Sign in to ${CHOSEN.url}`)
  })

  it('signs in to the arrival server once, behind the loading screen, under StrictMode too', async () => {
    render(
      <StrictMode>
        <WildflowerMenu chosenServer={CHOSEN} signInOnArrivalTo={CHOSEN.url} />
      </StrictMode>
    )

    await waitFor(() => {
      expect(connectMock).toHaveBeenCalledTimes(1)
    })
    expect(connectMock).toHaveBeenCalledWith(CHOSEN.url)
    expect(screen.getByText('Loading…')).toBeDefined()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('draws the menu with the reason beside the chosen server when the sign-in on arrival fails', async () => {
    connectMock.mockResolvedValue('Could not reach the server.')
    render(<WildflowerMenu chosenServer={CHOSEN} signInOnArrivalTo={CHOSEN.url} />)

    const reason = await screen.findByText('Could not reach the server.')
    // Beside the chosen server's row: ahead of it, and so of every pick.
    expect(
      reason.compareDocumentPosition(chosenServerButton()) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(chosenServerButton().hasAttribute('disabled')).toBe(false)
    expect(connectMock).toHaveBeenCalledTimes(1)
  })

  it('does not connect on a later render that names another server', async () => {
    const { rerender } = render(<WildflowerMenu />)

    rerender(<WildflowerMenu chosenServer={CHOSEN} signInOnArrivalTo={CHOSEN.url} />)

    await act(async () => {
      await Promise.resolve()
    })
    expect(connectMock).not.toHaveBeenCalled()
  })

  it.each(['navigate', 'reload'] as const)(
    'signs in on arrival on a page loaded by a %s',
    async (loadType) => {
      browserRecordsPageLoadAs(loadType)
      render(<WildflowerMenu chosenServer={CHOSEN} signInOnArrivalTo={CHOSEN.url} />)

      await waitFor(() => {
        expect(connectMock).toHaveBeenCalledWith(CHOSEN.url)
      })
      expect(screen.getByText('Loading…')).toBeDefined()
    }
  )

  it('signs in on arrival when Back was to another page, which sent the reader here', async () => {
    browserRecordsPageLoadAs('back_forward', new URL('/home', window.location.href).href)
    render(<WildflowerMenu chosenServer={CHOSEN} signInOnArrivalTo={CHOSEN.url} />)

    await waitFor(() => {
      expect(connectMock).toHaveBeenCalledWith(CHOSEN.url)
    })
  })

  it('waits for the reader on a page loaded by Back or Forward, the chosen server one press away', async () => {
    browserRecordsPageLoadAs('back_forward')
    const user = userEvent.setup()
    render(
      <StrictMode>
        <WildflowerMenu chosenServer={CHOSEN} signInOnArrivalTo={CHOSEN.url} />
      </StrictMode>
    )

    await act(async () => {
      await Promise.resolve()
    })
    expect(connectMock).not.toHaveBeenCalled()
    expect(screen.queryByText('Loading…')).toBeNull()

    await user.click(chosenServerButton())

    expect(connectMock).toHaveBeenCalledTimes(1)
    expect(connectMock).toHaveBeenCalledWith(CHOSEN.url)
  })

  it('comes back usable, chosen server’s row included, when restored from the back-forward cache', async () => {
    render(<WildflowerMenu chosenServer={CHOSEN} signInOnArrivalTo={CHOSEN.url} />)
    await act(async () => {
      await connectMock.mock.results[0]?.value
    })
    // Leaving for the authorization server, and an ordinary `pageshow` (a fresh
    // load) is not a restore: the loading screen stays.
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }))
    })
    expect(screen.getByText('Loading…')).toBeDefined()

    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })

    expect(chosenServerButton().hasAttribute('disabled')).toBe(false)
    expect(chosenServerButton().textContent).toBe(`Sign in to ${CHOSEN.url}`)
    expect(demoPresetButton().hasAttribute('disabled')).toBe(false)
  })
})

describe('ConnectMenu, the Local Network Access hint', () => {
  // The published site is served over https; jsdom's own page is plain http.
  const onPublishedSite = (): void => {
    vi.stubGlobal('location', new URL('https://medications.wildflowerhealth.io/'))
  }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('follows an unreachable loopback server’s reason on the published site', async () => {
    onPublishedSite()
    redirectToSignInMock.mockReturnValue(
      Effect.succeed(SmartSupport.Unreachable({ reason: 'Failed to fetch' }))
    )
    const user = userEvent.setup()
    render(<ConnectMenu {...PROPS} />)

    await enterFreeUrl(user, 'Another FHIR R4 server', 'FHIR base URL', LOOPBACK_ORIGIN)

    await waitFor(() => {
      expect(screen.getByText(/Could not reach http:\/\/127\.0\.0\.1:8123/)).toBeDefined()
    })
    expect(screen.getByText(/Local Network Access/)).toBeDefined()
  })

  it('follows the problem a Wildflower sign-in reports for a loopback server on the published site', async () => {
    onPublishedSite()
    connectMock.mockResolvedValue('Could not reach the server.')
    const user = userEvent.setup()
    render(<WildflowerMenu />)

    await connectToLoopback(user)

    await waitFor(() => {
      expect(screen.getByText(/Could not reach the server\. .*Local Network Access/)).toBeDefined()
    })
  })

  it('follows a rejected Wildflower sign-in’s message for a loopback server on the published site', async () => {
    onPublishedSite()
    connectMock.mockRejectedValue(new Error('discovery failed'))
    const user = userEvent.setup()
    render(<WildflowerMenu />)

    await connectToLoopback(user)

    await waitFor(() => {
      expect(screen.getByText(/discovery failed .*Local Network Access/)).toBeDefined()
    })
  })

  it('is left out for a remote server, which has no such prompt', async () => {
    onPublishedSite()
    connectMock.mockResolvedValue('Could not reach the server.')
    const user = userEvent.setup()
    render(<WildflowerMenu />)

    await connectToRelayName(user, 'banting')

    await waitFor(() => {
      expect(screen.getByText('Could not reach the server.')).toBeDefined()
    })
    expect(screen.queryByText(/Local Network Access/)).toBeNull()
  })

  it('is left out on a plain-http page, which is not reaching from public into local', async () => {
    connectMock.mockResolvedValue('Could not reach the server.')
    const user = userEvent.setup()
    render(<WildflowerMenu />)

    await connectToLoopback(user)

    await waitFor(() => {
      expect(screen.getByText('Could not reach the server.')).toBeDefined()
    })
    expect(screen.queryByText(/Local Network Access/)).toBeNull()
  })
})

describe('ConnectMenu, a plain-http server from an https page', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('refuses a SMART launch against it, saying why, on the published site', async () => {
    vi.stubGlobal('location', new URL('https://medications.wildflowerhealth.io/'))
    const user = userEvent.setup()
    render(<ConnectMenu {...PROPS} />)

    await enterFreeUrl(user, 'Another FHIR R4 server', 'FHIR base URL', 'http://fhir.example/r4')

    expect(screen.getByText(/served over https.*http:\/\/fhir\.example\/r4/)).toBeDefined()
    expect(redirectToSignInMock).not.toHaveBeenCalled()
    // Refused, not launching: the menu is ready for another pick.
    expect(demoPresetButton().hasAttribute('disabled')).toBe(false)
  })

  it('refuses a Wildflower sign-in to it, saying why, on the published site', async () => {
    vi.stubGlobal('location', new URL('https://launcher.wildflowerhealth.io/'))
    const user = userEvent.setup()
    render(<WildflowerMenu />)

    await enterFreeUrl(
      user,
      'Another Wildflower server',
      'Server URL',
      'http://my-server.example.com'
    )

    expect(screen.getByText(/served over https.*http:\/\/my-server\.example\.com/)).toBeDefined()
    expect(connectMock).not.toHaveBeenCalled()
  })

  it('still connects to a loopback server, which the browser allows', async () => {
    vi.stubGlobal('location', new URL('https://launcher.wildflowerhealth.io/'))
    const user = userEvent.setup()
    render(<WildflowerMenu />)

    await connectToLoopback(user)

    expect(connectMock).toHaveBeenCalledWith(LOOPBACK_ORIGIN)
  })

  it('connects to it from a plain-http page, which is not blocked', async () => {
    const user = userEvent.setup()
    render(<ConnectMenu {...PROPS} />)

    await enterFreeUrl(user, 'Another FHIR R4 server', 'FHIR base URL', 'http://fhir.example/r4')

    expect(redirectToSignInMock).toHaveBeenCalledWith(
      expect.objectContaining({ fhirBaseUrl: 'http://fhir.example/r4' }),
      undefined
    )
  })
})
