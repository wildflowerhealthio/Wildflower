import { QueryClient } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { Option } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import catalogJson from '../../public/apps.json' with { type: 'json' }
import { renderSiteAt } from '../render-site.test-helpers.tsx'
import { waitsOnServer } from '../server-session/boot.ts'
import { APP_CATALOG_CLIENT_ID } from '../server-session/registration.ts'
import { rememberSignedInServer } from '../server-session/signed-in-server.ts'
import { type AuthorizedRequest, SERVER_URL, type StubPage } from '../stub-server.test-helpers.ts'

// jsdom has no modal `<dialog>`: opening and closing one is its `open` attribute.
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(): void {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function close(): void {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const HOST = 'hopper.relay.example'

const appNamed = (name: string): (typeof catalogJson)[number] => {
  const app = catalogJson.find((entry) => entry.name === name)
  if (app === undefined) throw new Error(`apps.json lists no ${name}`)
  return app
}
const medications = appNamed('Wildflower Medications')
const pebble = appNamed('FHIR Sync for Pebble')
// Its id in the server's own catalog.
const SERVER_DOCS_ID = '36a8d5fb-cb9e-4353-b0b8-42d98632216a'
const MEDICATIONS_CLIENT_ID = medications.preassignedCredentials?.clientId ?? ''

/** The part of an app's page about the reader's server. */
const onYourServer = async (): Promise<ReturnType<typeof within>> =>
  within(await screen.findByRole('region', { name: 'On your server' }))

/** Presses the button `name`, once it can be pressed. */
const press = async (name: string): Promise<void> => {
  fireEvent.click(await (await onYourServer()).findByRole('button', { name }))
}

/** The discoveries of a server whose first answers only when told to, and whose later ones answer at once. */
interface FirstDiscoverySlow {
  readonly beforeDiscovery: () => Promise<void>
  /** How many times its discovery was asked for. */
  readonly timesAsked: () => number
  readonly answerFirst: () => void
}

const firstDiscoverySlow = (): FirstDiscoverySlow => {
  let answerFirst = (): void => undefined
  const waits = [
    new Promise<void>((resolve) => {
      answerFirst = resolve
    }),
  ]
  let timesAsked = 0
  return {
    beforeDiscovery: () => {
      timesAsked += 1
      return waits.shift() ?? Promise.resolve()
    },
    timesAsked: () => timesAsked,
    answerFirst: () => {
      answerFirst()
    },
  }
}

/** The open choice of a server. */
const serverChoice = (): HTMLElement =>
  screen.getByRole('dialog', { name: 'Add apps to your server' })

/** Picks the stub server in the open choice of a server. */
const connectStubServer = (): void => {
  const anotherServer = within(
    within(serverChoice()).getByRole('form', { name: 'Another Wildflower server' })
  )
  fireEvent.change(anotherServer.getByLabelText('Server URL'), { target: { value: SERVER_URL } })
  fireEvent.click(anotherServer.getByRole('button', { name: 'Connect' }))
}

/**
 * Checks that a sign-in called off did nothing more once its server answered.
 * A second sign-in must have been started after that answer: it runs behind
 * the first, so once the page has left for it, the first has done whatever it
 * was going to do.
 */
const expectOnlyTheSecondSignIn = async (page: StubPage): Promise<void> => {
  await waitFor(() => {
    expect(page.left).toHaveLength(1)
  })
  expect({ left: page.left.length, timesStored: page.timesStored() }).toEqual({
    left: 1,
    timesStored: 1,
  })
}

/** The question asked before the app is removed. */
const inRemovalQuestion = (): ReturnType<typeof within> =>
  within(screen.getByRole('dialog', { name: 'Remove Wildflower Medications?' }))

const withoutReads = (requests: readonly AuthorizedRequest[]): readonly AuthorizedRequest[] =>
  requests.filter(({ method }) => method !== 'GET')

describe('an app’s page, for the reader’s server', () => {
  it('should offer to connect one while signed out, and nothing for an app that is never added', async () => {
    renderSiteAt(`/app/${medications.id}`)
    expect(
      (await onYourServer()).getByRole('button', { name: 'Connect your server to add it' })
    ).toBeTruthy()
    cleanup()
    renderSiteAt(`/app/${pebble.id}`)
    expect((await onYourServer()).queryByRole('button')).toBeNull()
  })

  it('should say an entry the server wouldn’t accept can’t be added, and offer no Add', async () => {
    const withFragment = { ...medications, launchUrl: `${medications.launchUrl}#/start` }
    renderSiteAt(`/app/${medications.id}`, {
      signedIn: true,
      catalogText: JSON.stringify(
        catalogJson.map((entry) => (entry.id === medications.id ? withFragment : entry))
      ),
    })
    expect(
      await (
        await onYourServer()
      ).findByText(
        'This app can’t be added: its catalog entry isn’t one your server accepts. Its publisher can fix it.'
      )
    ).toBeTruthy()
    expect((await onYourServer()).queryByRole('button', { name: `Add to ${HOST}` })).toBeNull()
  })

  it('should add the app with its registration, launch page and icon, and say it is set up', async () => {
    const { server } = renderSiteAt(`/app/${medications.id}`, { signedIn: true })
    await press(`Add to ${HOST}`)
    expect((await (await onYourServer()).findByRole('status')).textContent).toBe(
      `Wildflower Medications is set up on ${HOST}.`
    )
    expect(document.activeElement).toBe((await onYourServer()).getByRole('status'))
    expect(withoutReads(server.requests)).toEqual([
      {
        method: 'POST',
        path: '/authorization/register',
        bearer: 'Bearer the-token',
        body: {
          client_id: MEDICATIONS_CLIENT_ID,
          client_name: medications.name,
          redirect_uris: medications.preassignedCredentials?.redirectUris,
          grant_types: medications.preassignedCredentials?.grantTypes,
          token_endpoint_auth_method: 'none',
          scope: medications.scopes?.join(' '),
          software_id: medications.id,
          initiate_login_uri: medications.launchUrl,
          logo_uri: medications.iconUrl,
        },
      },
    ])
    expect(
      (await onYourServer()).getByRole('link', { name: 'Go to your launcher' }).getAttribute('href')
    ).toBe('https://launcher.wildflowerhealth.io/?iss=https%3A%2F%2Fhopper.relay.example')
  })

  it('should ask before removing the app, then say it is gone and offer to add it again', async () => {
    const { server } = renderSiteAt(`/app/${medications.id}`, {
      signedIn: true,
      clients: { [MEDICATIONS_CLIENT_ID]: medications.id },
    })
    await press('Remove')
    fireEvent.click(inRemovalQuestion().getByRole('button', { name: 'Cancel' }))
    expect(withoutReads(server.requests)).toEqual([])
    await press('Remove')
    expect(inRemovalQuestion().getByText(/signed out everywhere/)).toBeTruthy()
    fireEvent.click(inRemovalQuestion().getByRole('button', { name: 'Remove' }))
    const standing = await screen.findByText(`Wildflower Medications was removed from ${HOST}.`)
    expect(document.activeElement).toBe(standing)
    expect((await onYourServer()).getByRole('button', { name: `Add to ${HOST}` })).toBeTruthy()
    expect(withoutReads(server.requests).map(({ method, path }) => `${method} ${path}`)).toEqual([
      `DELETE /authorization/register/${MEDICATIONS_CLIENT_ID}`,
    ])
  })

  it('should show a change the server confirmed even when reading again fails', async () => {
    let changed = false
    renderSiteAt(`/app/${medications.id}`, {
      signedIn: true,
      queryClient: new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } }),
      answer: ({ method }) => {
        if (method === 'POST') changed = true
        return method === 'GET' && changed ? new Response(null, { status: 503 }) : undefined
      },
    })
    await press(`Add to ${HOST}`)
    expect((await (await onYourServer()).findByRole('status')).textContent).toBe(
      `Wildflower Medications is set up on ${HOST}.`
    )
  })

  it('should not say an add failed when the server made it and only its answer was lost', async () => {
    renderSiteAt(`/app/${medications.id}`, { signedIn: true, losesAnswersToChanges: true })
    await press(`Add to ${HOST}`)
    expect((await (await onYourServer()).findByRole('status')).textContent).toBe(
      `Wildflower Medications is set up on ${HOST}.`
    )
    expect(document.activeElement).toBe((await onYourServer()).getByRole('status'))
    expect((await onYourServer()).queryByRole('alert')).toBeNull()
  })

  it('should offer to add an app the reader only signed in to before', async () => {
    renderSiteAt(`/app/${medications.id}`, {
      signedIn: true,
      clients: { [MEDICATIONS_CLIENT_ID]: null },
    })
    await press(`Add to ${HOST}`)
    expect((await (await onYourServer()).findByRole('status')).textContent).toContain('is set up')
  })

  it('should not offer to remove the App Catalog itself', async () => {
    // Its id in the server's own catalog.
    const id = '06aca74c-62ff-491a-a66f-400c23e5e945'
    renderSiteAt(`/app/${id}`, { signedIn: true, clients: { [APP_CATALOG_CLIENT_ID]: id } })
    expect(await (await onYourServer()).findByText(/the app you’re using now/)).toBeTruthy()
    expect((await onYourServer()).queryByRole('button', { name: 'Remove' })).toBeNull()
  })

  it.each([
    [
      'what the server said, when it refuses the entry',
      Response.json(
        { error: 'invalid_client_metadata', error_description: 'scope must be shorter' },
        { status: 400 }
      ),
      'Your server wouldn’t add it: it didn’t accept this app’s catalog entry. Your server said: “scope must be shorter”',
    ],
    [
      'that the sign-in may not add apps',
      Response.json(
        { error: 'InsufficientScope', missingScopes: ['wildflower/Client.c'] },
        { status: 403 }
      ),
      'Your sign-in here isn’t allowed to add apps to your server. Sign in again and allow it.',
    ],
    [
      'to try again, for anything else',
      new Response(null, { status: 500 }),
      'Couldn’t add it. Try again in a moment.',
    ],
  ])('should say %s, above a button to try again', async (_what, refusal, message) => {
    renderSiteAt(`/app/${medications.id}`, {
      signedIn: true,
      answer: ({ method }) => (method === 'POST' ? refusal.clone() : undefined),
    })
    await press(`Add to ${HOST}`)
    expect((await (await onYourServer()).findByRole('alert')).textContent).toBe(message)
    expect((await onYourServer()).getByRole('button', { name: `Add to ${HOST}` })).toBeTruthy()
  })

  it('should say why the server refused a remove, and offer it again', async () => {
    renderSiteAt(`/app/${medications.id}`, {
      signedIn: true,
      clients: { [MEDICATIONS_CLIENT_ID]: medications.id },
      answer: ({ method }) =>
        method === 'DELETE'
          ? Response.json(
              { error: 'HostEnsuredClient', clientId: MEDICATIONS_CLIENT_ID },
              { status: 403 }
            )
          : undefined,
    })
    await press('Remove')
    fireEvent.click(inRemovalQuestion().getByRole('button', { name: 'Remove' }))
    expect((await (await onYourServer()).findByRole('alert')).textContent).toBe(
      'This app can’t be removed here: your server sets it up itself each time it starts.'
    )
    expect((await onYourServer()).getByRole('button', { name: 'Remove' })).toBeTruthy()
  })

  it.each(['GET', 'POST'])(
    'should offer to sign in again once a %s is refused as no longer signed in, and come back here',
    async (refusedMethod) => {
      const { page } = renderSiteAt(`/app/${medications.id}`, {
        signedIn: true,
        answer: ({ method }) =>
          method === refusedMethod ? new Response(null, { status: 401 }) : undefined,
      })
      if (refusedMethod === 'POST') await press(`Add to ${HOST}`)
      await press('Sign in again')
      await waitFor(() => {
        expect(page.left).toHaveLength(1)
      })
      expect([...page.stored.values()].join('')).toContain(`/app/${medications.id}`)
    }
  )

  it('should ask the server to allow more when signing in again after it refused a change', async () => {
    const { page } = renderSiteAt(`/app/${medications.id}`, {
      signedIn: true,
      answer: ({ method }) =>
        method === 'POST'
          ? Response.json(
              { error: 'InsufficientScope', missingScopes: ['wildflower/Client.c'] },
              { status: 403 }
            )
          : undefined,
    })
    await press(`Add to ${HOST}`)
    await press('Sign in again')
    await waitFor(() => {
      expect(page.left).toHaveLength(1)
    })
    expect(new URL(page.left[0] ?? '').searchParams.get('prompt')).toBe('consent')
  })

  it('should sign in again as before once the sign-in has only ended', async () => {
    const { page } = renderSiteAt(`/app/${medications.id}`, {
      signedIn: true,
      answer: () => new Response(null, { status: 401 }),
    })
    await press('Sign in again')
    await waitFor(() => {
      expect(page.left).toHaveLength(1)
    })
    expect(new URL(page.left[0] ?? '').searchParams.has('prompt')).toBe(false)
  })

  it('should drop a sign-in to a server the reader has since disconnected from', async () => {
    const discovery = firstDiscoverySlow()
    const { page } = renderSiteAt(`/app/${medications.id}`, {
      signedIn: true,
      answer: () => new Response(null, { status: 401 }),
      beforeDiscovery: discovery.beforeDiscovery,
    })
    await press('Sign in again')
    fireEvent.click((await onYourServer()).getByRole('button', { name: 'Disconnect' }))
    discovery.answerFirst()
    await press('Connect your server to add it')
    connectStubServer()
    await expectOnlyTheSecondSignIn(page)
  })

  it('should drop a sign-in once the reader has gone to another page', async () => {
    const discovery = firstDiscoverySlow()
    const { page } = renderSiteAt(`/app/${medications.id}`, {
      signedIn: true,
      answer: () => new Response(null, { status: 401 }),
      beforeDiscovery: discovery.beforeDiscovery,
    })
    await press('Sign in again')
    fireEvent.click(screen.getByRole('link', { name: 'All apps' }))
    await screen.findByRole('heading', { level: 1, name: 'Wildflower App Catalog' })
    discovery.answerFirst()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }))
    await expectOnlyTheSecondSignIn(page)
  })

  it('should drop a sign-in to a server whose choice was closed again', async () => {
    const discovery = firstDiscoverySlow()
    const { page } = renderSiteAt('/', { beforeDiscovery: discovery.beforeDiscovery })
    fireEvent.click(await screen.findByRole('button', { name: 'connect your server' }))
    connectStubServer()
    await waitFor(() => {
      expect(discovery.timesAsked()).toBe(1)
    })
    fireEvent.click(within(serverChoice()).getByRole('button', { name: 'Close' }))
    discovery.answerFirst()
    fireEvent.click(screen.getByRole('button', { name: 'connect your server' }))
    connectStubServer()
    await expectOnlyTheSecondSignIn(page)
  })

  it('should keep the page of an app that came with the server once the sign-in has ended', async () => {
    renderSiteAt(`/app/${SERVER_DOCS_ID}`, {
      signedIn: true,
      answer: () => new Response(null, { status: 401 }),
    })
    expect(await screen.findByRole('button', { name: 'Sign in again' })).toBeTruthy()
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Wildflower Server Docs' })
    ).toBeTruthy()
  })

  it('should say why a sign-in failed on the page of an app only the server lists, and offer to connect', async () => {
    renderSiteAt(`/app/${SERVER_DOCS_ID}`, {
      signInProblem: { reason: 'It didn’t answer.', serverUrl: Option.some(SERVER_URL) },
    })
    expect(await screen.findByText(`Couldn’t connect ${HOST}. It didn’t answer.`)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'connect your server' })).toBeTruthy()
  })

  it('should say why a sign-in failed, above the offer to connect', async () => {
    renderSiteAt(`/app/${medications.id}`, {
      signInProblem: { reason: 'It didn’t answer.', serverUrl: Option.some(SERVER_URL) },
    })
    expect(
      await (await onYourServer()).findByText(`Couldn’t connect ${HOST}. It didn’t answer.`)
    ).toBeTruthy()
  })
})

describe('the list, for the reader’s server', () => {
  it('should mark the apps set up on it, with those that came with it first', async () => {
    renderSiteAt('/', { signedIn: true, clients: { [MEDICATIONS_CLIENT_ID]: medications.id } })
    await screen.findByText('Set up')
    expect(
      screen
        .getAllByRole('heading', { level: 2 })
        .slice(0, 4)
        .map(({ textContent }) => textContent)
    ).toEqual([
      'From your server',
      'Wildflower App Catalog',
      'Wildflower Server Docs',
      'Wildflower Medications Set up',
    ])
  })

  it('should ask the server what is set up once, however the list is then narrowed', async () => {
    const { server } = renderSiteAt('/', {
      signedIn: true,
      clients: { [MEDICATIONS_CLIENT_ID]: medications.id },
    })
    await screen.findByText('Set up')
    const searchField = screen.getByRole('searchbox', { name: 'Search' })
    fireEvent.change(searchField, { target: { value: 'matches no app at all' } })
    await screen.findByText('No apps match.')
    fireEvent.change(searchField, { target: { value: '' } })
    await screen.findAllByText('Set up')
    expect(server.requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'GET /authorization/clients',
    ])
  })

  it('should be the public catalog again once disconnected, and stay so on a reload', async () => {
    const { page } = renderSiteAt('/', {
      signedIn: true,
      clients: { [MEDICATIONS_CLIENT_ID]: medications.id },
    })
    rememberSignedInServer(page, SERVER_URL)
    await screen.findByText('Set up')
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    expect(await screen.findByRole('button', { name: 'connect your server' })).toBeTruthy()
    expect(screen.queryByText('Set up')).toBeNull()
    expect(screen.queryByText('From your server')).toBeNull()
    expect(waitsOnServer(page)).toBe(false)
  })

  it('should say when what is set up can’t be read, rather than mark nothing', async () => {
    renderSiteAt('/', {
      signedIn: true,
      answer: () =>
        Response.json(
          { error: 'InsufficientScope', missingScopes: ['wildflower/Client.r'] },
          { status: 403 }
        ),
    })
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Your sign-in isn’t allowed to see which apps are set up. Sign in again and allow it.'
    )
    expect(screen.getByRole('button', { name: 'Sign in again' })).toBeTruthy()
  })

  it('should say when the server’s own apps can’t be read, and try again', async () => {
    let answers = false
    renderSiteAt('/', {
      signedIn: true,
      queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
      serverCatalogAnswers: () => answers,
    })
    const unread = await screen.findByText(/Couldn’t read the apps that come with your server/)
    answers = true
    fireEvent.click(within(unread).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('link', { name: 'Wildflower Server Docs' })).toBeTruthy()
  })

  it('should connect a server from a dialog outside the sentence that offers it', async () => {
    renderSiteAt('/')
    const offer = await screen.findByRole('button', { name: 'connect your server' })
    fireEvent.click(offer)
    const dialog = screen.getByRole('dialog', { name: 'Add apps to your server' })
    expect(offer.closest('p')?.contains(dialog)).toBe(false)
    expect(within(dialog).queryByText(/Demo Server/)).toBeNull()
  })
})
