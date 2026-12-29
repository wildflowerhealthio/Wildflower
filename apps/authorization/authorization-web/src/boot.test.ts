import { HttpClient } from '@effect/platform'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import {
  EMPTY_IN_PROCESS_BASE_URL,
  IN_PROCESS_BASE_URL,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { Effect, Option, Schema } from 'effect'
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { type Boot, browserBoot, deepRouteOf, type BootPage } from './boot.ts'
import { Landing } from './landing.tsx'

describe('browserBoot', () => {
  it('lands signed out on the server ?iss= names', async () => {
    // Arrange
    const page = stubPage(`/authorization/?iss=${encodeURIComponent(SERVER_URL)}`)

    // Act
    const boot = await browserBoot(page, '/authorization/')

    // Assert
    expect(boot.tag).toBe('SignedOut')
    expect(boot.tag === 'SignedOut' ? boot.landing.arrivalServerUrl : undefined).toBe(SERVER_URL)
  })

  it('signs in from ?iss= and settles on where the reader was headed, still naming the server', async () => {
    // Arrange — a deep link opened signed out starts its sign-in from the landing.
    const page = stubPage(`/authorization/approved/grant-1?iss=${encodeURIComponent(SERVER_URL)}`)
    const arrival = await browserBoot(page, '/authorization/')
    if (arrival.tag !== 'SignedOut') throw new Error('expected the landing')
    const started = await arrival.landing.signIn.start(SERVER_URL)
    const state = new URL(started.tag === 'Ok' ? started.value : '').searchParams.get('state')
    // The authorization server sends the reader back to the app root.
    page.navigate(
      `/authorization/?code=code-1&state=${state ?? ''}&iss=${encodeURIComponent(SERVER_URL)}`
    )

    // Act
    const returned = await browserBoot(page, '/authorization/')

    // Assert
    expect(returned.tag).toBe('SignedIn')
    expect(returned.tag === 'SignedIn' ? returned.session.accessToken : undefined).toEqual(
      Option.some('tok_owner')
    )
    expect(page.url()).toBe(`/authorization/approved/grant-1?iss=${encodeURIComponent(SERVER_URL)}`)
  })

  it('points ?iss= back at the server a failed sign-in was to', async () => {
    // Arrange
    const page = stubPage('/authorization/')
    const arrival = await browserBoot(page, '/authorization/')
    if (arrival.tag !== 'SignedOut') throw new Error('expected the landing')
    await arrival.landing.signIn.start(SERVER_URL)
    page.navigate('/authorization/?error=access_denied')

    // Act
    const returned = await browserBoot(page, '/authorization/')

    // Assert
    expect(page.url()).toBe(`/authorization/?iss=${encodeURIComponent(SERVER_URL)}`)
    expect(returned.tag === 'SignedOut' ? returned.landing.bootSignInProblem?.serverUrl : '').toBe(
      SERVER_URL
    )
  })
})

describe('browserBoot on a server inside the page', () => {
  afterEach(() => {
    cleanup()
    vi.doUnmock('./demo-access-records.ts')
    vi.resetModules()
  })

  it.each([
    ['the demo', IN_PROCESS_BASE_URL.href, 3],
    ['the empty server', EMPTY_IN_PROCESS_BASE_URL.href, 0],
  ])(
    'opens %s with no token, leaving the address as it is',
    async (_name, serverUrl, grantCount) => {
      // Arrange
      const path = `/authorization/?iss=${encodeURIComponent(serverUrl)}`
      const page = stubPage(path)

      // Act
      const boot = await browserBoot(page, '/authorization/')

      // Assert
      expect(boot).toMatchObject({
        tag: 'SignedIn',
        session: { serverUrl, accessToken: Option.none() },
      })
      expect(await listedGrants(boot)).toHaveLength(grantCount)
      expect(page.url()).toBe(path)
    }
  )

  it.each([
    ['Open the demo', '/authorization/', IN_PROCESS_BASE_URL.href, 3],
    ['Start on an empty server', '/authorization/', EMPTY_IN_PROCESS_BASE_URL.href, 0],
    ['Open the demo', '/authorization/approved/grant-1', IN_PROCESS_BASE_URL.href, 3],
  ])(
    '“%s” on the menu at %s opens that server at the app root',
    async (label, path, serverUrl, grantCount) => {
      // Arrange
      const page = stubPage(path)
      await showLanding(page)

      // Act
      fireEvent.click(screen.getByRole('button', { name: label }))

      // Assert
      const opened = `/authorization/?iss=${encodeURIComponent(serverUrl)}`
      await waitFor(() => {
        expect(page.left()).toEqual([opened])
      })
      expect(page.url()).toBe(opened)
      expect(await listedGrants(await browserBoot(page, '/authorization/'))).toHaveLength(
        grantCount
      )
    }
  )

  it('opens from its address typed in the menu', async () => {
    // Arrange
    const page = stubPage('/authorization/')
    await showLanding(page)
    const freeEntry = within(screen.getByRole('form', { name: 'Another Wildflower server' }))

    // Act
    fireEvent.change(freeEntry.getByLabelText('Server URL'), {
      target: { value: `${EMPTY_IN_PROCESS_BASE_URL.href}/` },
    })
    fireEvent.click(freeEntry.getByRole('button', { name: 'Connect' }))

    // Assert
    await waitFor(() => {
      expect(page.left()).toEqual([
        `/authorization/?iss=${encodeURIComponent(EMPTY_IN_PROCESS_BASE_URL.href)}`,
      ])
    })
  })

  it('opens again on a grant’s own page, which still names one of the demo’s grants', async () => {
    // Arrange
    const [firstGrant] = await listedGrants(
      await browserBoot(
        stubPage(`/authorization/?iss=${encodeURIComponent(IN_PROCESS_BASE_URL.href)}`),
        '/authorization/'
      )
    )
    const path = `/authorization/approved/${firstGrant?.id ?? ''}?iss=${encodeURIComponent(IN_PROCESS_BASE_URL.href)}`
    const page = stubPage(path)

    // Act
    const reloaded = await browserBoot(page, '/authorization/')

    // Assert
    expect(page.url()).toBe(path)
    expect((await listedGrants(reloaded)).map(({ id }) => id)).toContain(firstGrant?.id)
  })

  it.each([
    ['./demo-access-records.ts', IN_PROCESS_BASE_URL.href, /^The demo did not open: ./],
    [
      './in-process-authorization-server.ts',
      EMPTY_IN_PROCESS_BASE_URL.href,
      /^The empty server did not open: ./,
    ],
  ])(
    'lands on the menu at the app root saying why, when %s can’t be loaded',
    async (module, serverUrl, reason) => {
      // Arrange
      vi.doMock(module, () => {
        throw new Error('Failed to fetch dynamically imported module')
      })
      const page = stubPage(`/authorization/approved/grant-1?iss=${encodeURIComponent(serverUrl)}`)

      // Act
      await showLanding(page)

      // Assert
      expect(screen.getByText(reason)).toBeTruthy()
      expect(screen.queryByRole('button', { name: /^Sign in to/ })).toBeNull()
      expect(page.url()).toBe('/authorization/')
      expect(page.left()).toEqual([])
    }
  )
})

describe('deepRouteOf', () => {
  it('names a route below the app root, and none for the root itself', () => {
    expect(deepRouteOf('/authorization/approved/grant-1', '/authorization/')).toBe(
      '/approved/grant-1'
    )
    expect(deepRouteOf('/authorization/', '/authorization/')).toBeUndefined()
    expect(deepRouteOf('/elsewhere/', '/authorization/')).toBeUndefined()
  })
})

// Helpers

/** Boot `page` and show the landing it lands on. */
const showLanding = async (page: BootPage): Promise<void> => {
  const boot = await browserBoot(page, '/authorization/')
  if (boot.tag !== 'SignedOut') throw new Error('expected the landing')
  render(createElement(Landing, boot.landing))
}

/** The grants the server `boot` opened on lists, read through its transport. */
const listedGrants = async (boot: Boot): Promise<readonly { readonly id: string }[]> => {
  if (boot.tag !== 'SignedIn') throw new Error('expected the signed-in app')
  return HttpClient.get(`${boot.session.authorizationApiUrl}grants`).pipe(
    Effect.flatMap((response) => response.json),
    Effect.map(Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ id: Schema.String })))),
    Effect.provide(boot.transport),
    Effect.runPromise
  )
}

/** The URL a `fetch` was called with. */
const urlOf = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') return input
  return input instanceof URL ? input.href : input.url
}

const SERVER_URL = 'https://pavlov.wildflowerhealth.io'

/** The SMART configuration a Wildflower server serves. */
const wildflowerConfiguration = {
  issuer: SERVER_URL,
  authorization_endpoint: `${SERVER_URL}/oauth/authorize`,
  authorization_response_iss_parameter_supported: true,
  token_endpoint: `${SERVER_URL}/oauth/token`,
  wildflower_authorization_api: `${SERVER_URL}/authorization/`,
  capabilities: ['wildflower-server'],
}

/**
 * The published page at `path`, whose `history.replaceState`, `location.assign`
 * and `navigate` move its location (`left` lists what was assigned), over a `fetch` that answers as a Wildflower server.
 */
const stubPage = (
  path: string
): BootPage & {
  readonly navigate: (path: string) => void
  readonly url: () => string
  readonly left: () => readonly string[]
} => {
  let current = new URL(path, 'https://wildflowerhealth.io')
  const store = new Map<string, string>()
  const left: string[] = []
  return {
    navigate: (next) => {
      current = new URL(next, current)
    },
    url: () => `${current.pathname}${current.search}`,
    left: () => left,
    fetch: (input) => {
      const url = urlOf(input)
      if (url.endsWith('/.well-known/smart-configuration')) {
        return Promise.resolve(Response.json(wildflowerConfiguration))
      }
      return Promise.resolve(
        Response.json({ access_token: 'tok_owner', token_type: 'Bearer', expires_in: 900 })
      )
    },
    crypto: globalThis.crypto,
    sessionStorage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => {
        store.set(key, value)
      },
      removeItem: (key) => {
        store.delete(key)
      },
    },
    location: {
      get href() {
        return current.href
      },
      get protocol() {
        return current.protocol
      },
      get pathname() {
        return current.pathname
      },
      get search() {
        return current.search
      },
      assign: (url) => {
        left.push(String(url))
        current = new URL(url, current)
      },
    },
    history: {
      replaceState: (_data, _unused, url) => {
        current = new URL(String(url), current)
      },
    },
  }
}
