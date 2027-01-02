import {
  FetchHttpClient,
  HttpApi,
  HttpApiBuilder,
  type HttpApiGroup,
  type HttpClient,
  HttpServer,
} from '@effect/platform'
import type { Client } from '@wildflowerhealthio/authorization-core/domain'
import {
  AccessManagement,
  RequireAuthMiddleware,
} from '@wildflowerhealthio/authorization-core/http-api-definition'
import type { BrowserSession, Grant } from '@wildflowerhealthio/authorization-react'
import { Array as Arr, Effect, Layer, Ref } from 'effect'

import { AUTHORIZATION_SCOPE } from './config.ts'

/** What a server has given access to: everything the access pages list. */
interface AccessRecords {
  readonly grants: readonly Grant[]
  /** The trusted apps. */
  readonly clients: readonly Client.Type[]
  readonly browserSessions: readonly BrowserSession[]
}

/**
 * The part of the authorization API the access pages use, answered here as far
 * as they ask. Where they never ask, this is simpler than a real server: it
 * doesn't refuse to disable an essential client, and disabling a client again
 * moves its `disabledAt`. They never ask for `GetSession` either, which is
 * answered because the API's group must be served whole.
 */
const AccessManagementApi = HttpApi.make('InProcessAuthorizationServerApi').add(
  AccessManagement.httpApiGroup
)

/** The first of `rows` that `isNamed` picks out, or a failure with `notFound`. */
const findOr = <Row, const NotFound>(
  rows: readonly Row[],
  isNamed: (row: Row) => boolean,
  notFound: NotFound
): Effect.Effect<Row, NotFound> =>
  Arr.findFirst(rows, isNamed).pipe(Effect.orElseFail(() => notFound))

/** The API's handlers over `records`, which each change is written back to. */
const accessManagementHandlers = (
  records: Ref.Ref<AccessRecords>
): Layer.Layer<
  HttpApiGroup.ApiGroup<'InProcessAuthorizationServerApi', 'access-management'>,
  never,
  RequireAuthMiddleware
> =>
  HttpApiBuilder.group(AccessManagementApi, 'access-management', (handlers) =>
    handlers
      .handle('GetSession', () =>
        Effect.succeed({ scopes: AUTHORIZATION_SCOPE.split(' '), browserSessionExpiresAt: null })
      )
      .handle('ListGrants', () => Effect.map(Ref.get(records), ({ grants }) => grants))
      .handle('GetGrant', ({ path: { id } }) =>
        Effect.flatMap(Ref.get(records), ({ grants }) =>
          findOr(grants, (grant) => grant.id === id, { error: 'GrantNotFound', id })
        )
      )
      .handle('RevokeGrant', ({ path: { id } }) =>
        Ref.get(records).pipe(
          Effect.flatMap(({ grants }) =>
            findOr(grants, (grant) => grant.id === id, { error: 'GrantNotFound', id })
          ),
          Effect.zipRight(
            Ref.update(records, (current) => ({
              ...current,
              grants: current.grants.filter((grant) => grant.id !== id),
            }))
          )
        )
      )
      .handle('ListClients', () => Effect.map(Ref.get(records), ({ clients }) => clients))
      .handle('UpdateClient', ({ path: { clientId }, payload }) =>
        Ref.get(records).pipe(
          Effect.flatMap(({ clients }) =>
            findOr(clients, (client) => client.clientId === clientId, {
              error: 'ClientNotFound',
              clientId,
            })
          ),
          Effect.map((client) => ({ ...client, ...payload })),
          Effect.tap((updatedClient) =>
            Ref.update(records, (current) => ({
              ...current,
              clients: current.clients.map((client) =>
                client.clientId === clientId ? updatedClient : client
              ),
            }))
          )
        )
      )
      // This server issues no tokens, so there is none to revoke.
      .handle('CreateRevocation', () => Effect.void)
      .handle('ListBrowserSessions', () =>
        Effect.map(Ref.get(records), ({ browserSessions }) => browserSessions)
      )
      .handle('RevokeBrowserSession', ({ path: { sid } }) =>
        Ref.get(records).pipe(
          Effect.flatMap(({ browserSessions }) =>
            findOr(browserSessions, (browserSession) => browserSession.sid === sid, {
              error: 'BrowserSessionNotFound',
              sid,
            })
          ),
          Effect.zipRight(
            Ref.update(records, (current) => ({
              ...current,
              browserSessions: current.browserSessions.filter(
                (browserSession) => browserSession.sid !== sid
              ),
            }))
          )
        )
      )
  )

/** Lets every request in: the server is open, and issues no token. */
const openToEveryRequest = Layer.succeed(
  RequireAuthMiddleware,
  RequireAuthMiddleware.of({ bearer: () => Effect.void })
)

/**
 * Open a new authorization server inside the page, holding `startingRecords`.
 * The transport is the only way to reach it: every change is kept in memory,
 * for as long as the transport is held.
 */
const openAuthorizationServer = (
  startingRecords: AccessRecords
): Layer.Layer<HttpClient.HttpClient> => {
  const records = Ref.unsafeMake(startingRecords)
  const { handler } = HttpApiBuilder.toWebHandler(
    HttpApiBuilder.api(AccessManagementApi).pipe(
      Layer.provide(accessManagementHandlers(records)),
      Layer.provide(openToEveryRequest),
      Layer.merge(HttpServer.layerContext)
    )
  )
  return FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(FetchHttpClient.Fetch, (input, init) => handler(new Request(input, init)))
    )
  )
}

export { type AccessRecords, openAuthorizationServer }
