/**
 * The server's list of clients and its own catalog, as the tests of what
 * the launcher reads of them answer them.
 */

import { Option } from 'effect'
import { vi } from 'vite-plus/test'

import serverCatalogJson from '../../../../host/wildflower-server/wildflower-server-rust/catalog/apps.json' with { type: 'json' }
import type { SetUpApp } from '../index.ts'

/** What a client's registration said of the app it is for, as the list answers it. */
interface ListedClientFields {
  readonly clientId: string
  readonly name: string
  readonly softwareId: string | null
  readonly initiateLoginUri?: string | null
  readonly logoUri?: string | null
  readonly disabledAt?: string | null
}

/** A client as `GET /authorization/clients` lists it. */
const listedClientOf = ({
  clientId,
  name,
  softwareId,
  initiateLoginUri = null,
  logoUri = null,
  disabledAt = null,
}: ListedClientFields): object => ({
  clientId,
  name,
  kind: 'public',
  redirectUris: [],
  allowedScopes: [],
  allowedGrantTypes: ['authorization_code'],
  registeredAt: '2026-12-31T12:00:00Z',
  disabledAt,
  softwareId,
  ...(initiateLoginUri === null ? {} : { initiateLoginUri }),
  ...(logoUri === null ? {} : { logoUri }),
  essential: false,
  kept: null,
  refreshPolicy: { idleTtlSeconds: null, maxTtlSeconds: null, endsWithBrowserSession: false },
})

/** The apps a Wildflower server's own catalog lists, as each is set up on a new server. */
const serverCatalogSetUpApps: readonly SetUpApp[] = serverCatalogJson.map((entry) => ({
  softwareId: entry.id,
  clientId: entry.preassignedCredentials.clientId,
  name: entry.name,
  launchPage: entry.launchUrl,
  logo: Option.some(entry.iconUrl),
}))

/** `setUpApp`'s client, as the list answers it. */
const listedClientOfSetUpApp = (setUpApp: SetUpApp): object =>
  listedClientOf({
    clientId: setUpApp.clientId,
    name: setUpApp.name,
    softwareId: setUpApp.softwareId,
    initiateLoginUri: setUpApp.launchPage,
    logoUri: Option.getOrNull(setUpApp.logo),
  })

/** A request for the server's catalog, as `fetch` was asked it. */
interface ServerCatalogRequest {
  readonly url: string
  readonly init: RequestInit | undefined
}

/**
 * Stubs the global `fetch`, which the server's catalog is read over, to
 * answer every request with `answer`, and gives every request it was asked.
 */
const stubServerCatalog = (answer: () => Response): ServerCatalogRequest[] => {
  const requests: ServerCatalogRequest[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>((input, init) => {
      requests.push({ url: input instanceof Request ? input.url : String(input), init })
      return Promise.resolve(answer())
    })
  )
  return requests
}

export {
  listedClientOf,
  listedClientOfSetUpApp,
  serverCatalogJson,
  serverCatalogSetUpApps,
  stubServerCatalog,
}
