import { HttpClient } from '@effect/platform'
import {
  arrivingSmartLaunchFrom,
  normalizeServerUrl,
  PageSecurity,
  type Session,
  WildflowerServer,
} from '@wildflowerhealthio/authorization-core/smart-client'
import { makeBearerAuthStateStore } from '@wildflowerhealthio/authorization-react'
import {
  EMPTY_IN_PROCESS_BASE_URL,
  IN_PROCESS_BASE_URL,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Effect, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { ServerKind } from './session/server-kind.ts'
import { type FinishedSignIn, RETAINED_SIGN_IN_REQUEST_KEY } from './sign-in.ts'
import {
  chosenServerUrl,
  ehrLaunchIn,
  logoutSettingsItem,
  manageAccessSource,
  searchAfterReturnLeg,
  serverSessionAtBoot,
  SIGNED_IN_SERVER_KEY,
} from './web-entry.ts'

describe('chosenServerUrl', () => {
  it('should choose the server the tab last signed in to when the URL names none', () => {
    // Arrange — the settled URL names no server; a sign-in kept its server
    // with its bearer.
    const store = memoryStore()
    signInTo(store, LOVELACE_SERVER_URL)

    // Act
    const chosen = chosenServerUrl('?tab=logs', store)

    // Assert
    expect(chosen).toBe(LOVELACE_SERVER_URL)
  })

  it('should choose the server ?server= names', () => {
    // Arrange
    const search = `?server=${encodeURIComponent(LOVELACE_SERVER_URL)}`

    // Act
    const chosen = chosenServerUrl(search, memoryStore())

    // Assert
    expect(chosen).toBe(LOVELACE_SERVER_URL)
  })

  it('should choose none when neither names one', () => {
    // Arrange / Act
    const chosen = chosenServerUrl('', memoryStore())

    // Assert — there is no default server; the reader picks one.
    expect(chosen).toBeUndefined()
  })

  it('should prefer a usable ?server= over the remembered server', () => {
    fc.assert(
      fc.property(fc.webUrl(), fc.webUrl(), (rememberedServerUrl, searchServerUrl) => {
        // Arrange
        const store = memoryStore()
        signInTo(store, rememberedServerUrl)
        const search = `?server=${encodeURIComponent(searchServerUrl)}`

        // Act
        const chosen = chosenServerUrl(search, store)

        // Assert
        expect(chosen).toBe(
          normalizeServerUrl(searchServerUrl) ?? normalizeServerUrl(rememberedServerUrl)
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('serverSessionAtBoot', () => {
  it.each([IN_PROCESS_BASE_URL.href, EMPTY_IN_PROCESS_BASE_URL.href])(
    'should open %s with no bearer, whether ?server= names it or the tab was using it',
    (serverUrl) => {
      // Arrange — a press on the menu, then a reload of the Home it opened.
      const search = `?server=${encodeURIComponent(serverUrl)}`
      const reloadedTab = memoryStore()
      signInTo(reloadedTab, serverUrl)

      // Act
      const pressed = serverSessionAtBoot(NO_SIGN_IN, search, memoryStore())
      const reloaded = serverSessionAtBoot(NO_SIGN_IN, '', reloadedTab)

      // Assert
      expect(pressed).toEqual(reloaded)
      expect(Option.getOrThrow(pressed)).toMatchObject({
        serverUrl,
        bearer: undefined,
        serverKind: { _tag: 'InProcess', fhirBaseUrl: serverUrl },
      })
    }
  )

  it('should open none for a server on the network, though the tab was on the demo', () => {
    // Act
    const session = serverSessionAtBoot(
      NO_SIGN_IN,
      `?server=${encodeURIComponent(LOVELACE_SERVER_URL)}`,
      tabOnTheDemo()
    )

    // Assert — the landing signs in to it.
    expect(session).toEqual(Option.none())
  })

  it('should open what a sign-in redeemed, though the tab was on the demo', () => {
    // Arrange
    const signedIn: Session = {
      accessToken: 'tok_hosted',
      scope: 'system/*.cruds',
      smartServer: WildflowerServer.make({ fhirBaseUrl: LOVELACE_SERVER_URL }),
      expiresInSeconds: 3600,
      patient: undefined,
      returnTo: '/settings',
    }

    // Act
    const session = serverSessionAtBoot(
      { tag: 'Ok', value: Option.some(signedIn) },
      '',
      tabOnTheDemo()
    )

    // Assert
    expect(session).toEqual(
      Option.some({
        serverUrl: LOVELACE_SERVER_URL,
        bearer: 'tok_hosted',
        expiresInSeconds: 3600,
        returnTo: '/settings',
        serverKind: ServerKind.Wildflower(),
      })
    )
  })

  it('should open none when a sign-in failed, so the landing can say why', () => {
    // Arrange — a reload mid-redemption: the failure names no server.
    const failed: FinishedSignIn = {
      tag: 'Failed',
      problem: { reason: 'Sign in again.', serverUrl: undefined },
    }

    // Act / Assert
    expect(serverSessionAtBoot(failed, '', tabOnTheDemo())).toEqual(Option.none())
    expect(Option.isSome(serverSessionAtBoot(NO_SIGN_IN, '', tabOnTheDemo()))).toBe(true)
  })

  it('should open none when nothing names a server', () => {
    expect(serverSessionAtBoot(NO_SIGN_IN, '', memoryStore())).toEqual(Option.none())
  })
})

describe('ehrLaunchIn', () => {
  it('should carry the launch, for the server its iss names', () => {
    // Arrange / Act
    const ehrLaunch = ehrLaunchIn(`?iss=${encodeURIComponent(LOVELACE_SERVER_URL)}&launch=nonce-1`)

    // Assert — the same server `?server=` is set to, so the landing's sign-in
    // on arrival is the one that carries it.
    expect(ehrLaunch).toEqual({ serverUrl: LOVELACE_SERVER_URL, launch: 'nonce-1' })
  })

  it('should find none in a standalone launch, a lone launch, or an unusable iss', () => {
    // Arrange / Act / Assert
    expect(ehrLaunchIn(`?iss=${encodeURIComponent(LOVELACE_SERVER_URL)}`)).toBeUndefined()
    expect(ehrLaunchIn('?launch=nonce-1')).toBeUndefined()
    expect(ehrLaunchIn('?iss=javascript%3Aalert(1)&launch=nonce-1')).toBeUndefined()
  })
})

describe('searchAfterReturnLeg', () => {
  it('should point a failed return leg back at the server it was signing in to', () => {
    // Arrange — the authorization server refused the launch and redirected back.
    const returnSearch =
      '?error=invalid_request&error_description=This+launch+has+expired.+Open+the+app+again.&state=s'

    // Act
    const settled = searchAfterReturnLeg(returnSearch, LOVELACE_SERVER_URL)

    // Assert
    expect(settled).toBe(`?server=${encodeURIComponent(LOVELACE_SERVER_URL)}`)
  })

  it("should take out the authorization server's iss, so it never reads as a launch", () => {
    // Arrange — a plain SMART server that names itself in its response
    // (RFC 9207), which is not the FHIR server the sign-in was to.
    const returnSearch = `?error=access_denied&state=s&iss=${encodeURIComponent('https://auth.example.org/realms/r')}`

    // Act
    const settled = searchAfterReturnLeg(returnSearch, LOVELACE_SERVER_URL)

    // Assert
    expect(settled).toBe(`?server=${encodeURIComponent(LOVELACE_SERVER_URL)}`)
    expect(Option.isNone(arrivingSmartLaunchFrom(settled))).toBe(true)
  })

  it('should only take the response out when no server is known', () => {
    // Arrange / Act
    const settled = searchAfterReturnLeg(
      `?code=c&state=s&iss=${encodeURIComponent(LOVELACE_SERVER_URL)}&tab=logs`,
      undefined
    )

    // Assert
    expect(settled).toBe('?tab=logs')
  })
})

describe('logoutSettingsItem', () => {
  it('should leave for the bare landing on logout, clearing the tab’s session storage', async () => {
    // Arrange — a PR preview served under a subpath, signed in to a remote
    // server, with a half-finished sign-in's record also in the tab.
    const page = stubPage()
    const bearerStore = makeBearerAuthStateStore(page.sessionStorage, SIGNED_IN_SERVER_KEY)
    bearerStore.writeSession({ serverUrl: LOVELACE_SERVER_URL, bearer: 'eyJ.owner.token' })
    page.sessionStorage.setItem(RETAINED_SIGN_IN_REQUEST_KEY, '{"state":"abc"}')
    const logout = logoutSettingsItem(page, '/pr-7/', bearerStore)

    // Act
    if (!('onClick' in logout) || logout.onClick === undefined) {
      throw new Error('the logout row is no action row')
    }
    logout.onClick()

    // Assert — the landing at the served base, with no server, in the URL or
    // the tab, to sign back in to, and nothing else left behind.
    expect(await page.assigned).toBe('/pr-7/')
    expect(page.sessionStorage.getItem(SIGNED_IN_SERVER_KEY)).toBeNull()
    expect(page.sessionStorage.getItem(RETAINED_SIGN_IN_REQUEST_KEY)).toBeNull()
  })
})

describe('manageAccessSource', () => {
  it('should read the server the store signed in to when the row renders, not before', () => {
    // Arrange
    const store = memoryStore()
    const source = manageAccessSource(
      discoveryPage([]),
      makeBearerAuthStateStore(store, SIGNED_IN_SERVER_KEY)
    )

    // Act
    signInTo(store, LOVELACE_SERVER_URL)

    // Assert
    expect(source.serverUrl()).toBe(LOVELACE_SERVER_URL)
  })

  it('should run discovery on the page’s fetch and scheme', async () => {
    // Arrange
    const sent: string[] = []
    const source = manageAccessSource(
      discoveryPage(sent),
      makeBearerAuthStateStore(memoryStore(), SIGNED_IN_SERVER_KEY)
    )

    // Act
    const pageSecurity = await Effect.runPromise(
      Effect.gen(function* () {
        const client = yield* HttpClient.HttpClient
        yield* client.get('https://example.test/.well-known/smart-configuration')
        return yield* PageSecurity
      }).pipe(Effect.provide(source.discovery))
    )

    // Assert
    expect(pageSecurity).toEqual({ pageIsSecure: true })
    expect(sent).toEqual(['https://example.test/.well-known/smart-configuration'])
  })
})

// Helpers

const LOVELACE_SERVER_URL = 'https://lovelace.relay.wildflowerhealth.io'

/** A `sessionStorage` stand-in with no browser behind it. */
const memoryStore = (): Pick<Storage, 'getItem' | 'setItem' | 'clear'> => {
  const items = new Map<string, string>()
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value)
    },
    clear: () => {
      items.clear()
    },
  }
}

/** What boot finds of a sign-in on a load that is no return from one. */
const NO_SIGN_IN: FinishedSignIn = { tag: 'Ok', value: Option.none() }

/** The storage of a tab that was on the demo. */
const tabOnTheDemo = (): Pick<Storage, 'getItem' | 'setItem'> => {
  const store = memoryStore()
  signInTo(store, IN_PROCESS_BASE_URL.href)
  return store
}

/** Sign in to `serverUrl` in `store`, as a redeemed sign-in does. */
const signInTo = (store: Pick<Storage, 'getItem' | 'setItem'>, serverUrl: string): void => {
  makeBearerAuthStateStore(store, SIGNED_IN_SERVER_KEY).writeSession({
    serverUrl,
    bearer: 'eyJ.owner.token',
  })
}

/**
 * A stub page. `assigned` resolves with the first URL the page is sent to.
 * `fetch` answers `204` (logout revocation's response).
 */
const stubPage = (): Parameters<typeof logoutSettingsItem>[0] & {
  readonly assigned: Promise<string>
  readonly sessionStorage: Pick<Storage, 'getItem' | 'setItem' | 'clear'>
} => {
  const assignment = Promise.withResolvers<string>()
  return {
    assigned: assignment.promise,
    fetch: () => Promise.resolve(new Response(null, { status: 204 })),
    location: {
      assign: (url: string | URL) => {
        assignment.resolve(String(url))
      },
    },
    sessionStorage: memoryStore(),
  }
}

/** An https page whose `fetch` records each URL it is sent to in `sent` and answers `{}`. */
const discoveryPage = (sent: string[]): Parameters<typeof manageAccessSource>[0] => ({
  fetch: (input) => {
    sent.push(input instanceof Request ? input.url : String(input))
    return Promise.resolve(new Response('{}'))
  },
  location: { protocol: 'https:' },
})
