import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import catalogJson from '../../public/apps.json' with { type: 'json' }
import { renderSiteAt } from '../render-site.test-helpers.tsx'
import { APP_CATALOG_CLIENT_ID } from '../server-session/registration.ts'
import type { AuthorizedRequest } from '../stub-server.test-helpers.ts'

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
const MEDICATIONS_CLIENT_ID = medications.preassignedCredentials?.clientId ?? ''

/** The part of an app's page about the reader's server. */
const onYourServer = async (): Promise<ReturnType<typeof within>> =>
  within(await screen.findByRole('region', { name: 'On your server' }))

/** Presses the button `name`, once it can be pressed. */
const press = async (name: string): Promise<void> => {
  fireEvent.click(await (await onYourServer()).findByRole('button', { name }))
}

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

  it('should add the app with its registration, launch page and icon, and say it is set up', async () => {
    const { server } = renderSiteAt(`/app/${medications.id}`, { signedIn: true })
    await press(`Add to ${HOST}`)
    expect((await (await onYourServer()).findByRole('status')).textContent).toBe(
      `Wildflower Medications is set up on ${HOST}.`
    )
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

  it('should ask before removing the app, and offer to add it again after', async () => {
    const { server } = renderSiteAt(`/app/${medications.id}`, {
      signedIn: true,
      clients: { [MEDICATIONS_CLIENT_ID]: medications.id },
    })
    await press('Remove')
    await press('Cancel')
    expect(withoutReads(server.requests)).toEqual([])
    await press('Remove')
    expect((await onYourServer()).getByText(/signed out everywhere/)).toBeTruthy()
    await press('Remove')
    expect(
      await (await onYourServer()).findByRole('button', { name: `Add to ${HOST}` })
    ).toBeTruthy()
    expect(withoutReads(server.requests).map(({ method, path }) => `${method} ${path}`)).toEqual([
      `DELETE /authorization/register/${MEDICATIONS_CLIENT_ID}`,
    ])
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
      'Your server wouldn’t add it: it didn’t accept this app’s catalog entry. It said: “scope must be shorter”',
    ],
    [
      'that the sign-in may not add apps',
      Response.json(
        { error: 'InsufficientScope', missingScopes: ['wildflower/Client.c'] },
        { status: 403 }
      ),
      'Your sign-in isn’t allowed to add apps. Disconnect, then connect again and allow it.',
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

  it('should offer to sign in again once the server no longer accepts the sign-in, and come back here', async () => {
    const { page } = renderSiteAt(`/app/${medications.id}`, {
      signedIn: true,
      answer: ({ method }) => (method === 'POST' ? new Response(null, { status: 401 }) : undefined),
    })
    await press(`Add to ${HOST}`)
    await press('Sign in again')
    await waitFor(() => {
      expect(page.left).toHaveLength(1)
    })
    expect([...page.stored.values()].join('')).toContain(`/app/${medications.id}`)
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

  it('should be the public catalog again once disconnected', async () => {
    renderSiteAt('/', { signedIn: true, clients: { [MEDICATIONS_CLIENT_ID]: medications.id } })
    await screen.findByText('Set up')
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    expect(await screen.findByRole('button', { name: 'connect your server' })).toBeTruthy()
    expect(screen.queryByText('Set up')).toBeNull()
    expect(screen.queryByText('From your server')).toBeNull()
  })
})
