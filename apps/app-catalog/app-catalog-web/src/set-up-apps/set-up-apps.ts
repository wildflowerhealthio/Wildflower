import {
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  addCatalogApp,
  type ClientRegistration,
  type ListedClient,
  removeCatalogApp,
} from '@wildflowerhealthio/app-catalog-core-js/registration'
import { AuthorizationServerHttpApiClient } from '@wildflowerhealthio/authorization-core/clients'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Data, Effect, Schema } from 'effect'

import { ServerConnection, useServerConnection } from '../server-session/server-connection.ts'
import type { ServerSession } from '../server-session/sign-in.ts'
import { isSignInRefused, runOnServer } from './server-requests.ts'

/** How many times a failed read is tried again, React Query's default. */
const RETRIES_AFTER_A_FAILED_READ = 3

/**
 * The query key of what is set up on `serverUrl`. A page has one sign-in, so
 * the server alone tells two reads apart.
 */
const setUpAppsQueryKey = (serverUrl: string): readonly string[] => ['set-up-apps', serverUrl]

/** The session of the connected server, or `null` when the page isn't signed in. */
const useSession = (): ServerSession | null => {
  const { connection } = useServerConnection()
  return ServerConnection.$is('Connected')(connection) ? connection.session : null
}

/**
 * Every client the connected server holds, which is what is set up on it. No
 * read while the page isn't signed in, or for a sign-in the server refuses,
 * which expires the connection.
 */
const useSetUpApps = (): UseQueryResult<readonly ListedClient[]> => {
  const { expire } = useServerConnection()
  const session = useSession()
  return useQuery({
    queryKey: setUpAppsQueryKey(session?.serverUrl ?? ''),
    enabled: session !== null,
    queryFn: async () => {
      if (session === null) throw new Error('no server is connected')
      try {
        return await runOnServer(
          session,
          Effect.flatMap(AuthorizationServerHttpApiClient, (server) =>
            server['access-management'].ListClients()
          )
        )
      } catch (failure) {
        if (isSignInRefused(failure)) expire()
        throw failure
      }
    },
    retry: (failureCount, failure) =>
      !isSignInRefused(failure) &&
      !isInsufficientScopeBody(failure) &&
      failureCount < RETRIES_AFTER_A_FAILED_READ,
  })
}

/** What to do to the app registered with some metadata. */
type AppChange = Data.TaggedEnum<{
  Add: { readonly clientMetadata: ClientRegistration.ClientMetadata }
  Remove: { readonly clientMetadata: ClientRegistration.ClientMetadata }
}>
const AppChange = Data.taggedEnum<AppChange>()

/**
 * Adds an app to the connected server or removes it, then reads again what is
 * set up, whether or not it worked: a server can make a change and lose the
 * answer.
 */
const useChangeApp = (): UseMutationResult<unknown, unknown, AppChange> => {
  const { expire } = useServerConnection()
  const session = useSession()
  const queryClient = useQueryClient()
  return useMutation<unknown, unknown, AppChange>({
    mutationFn: (appChange) => {
      if (session === null) throw new Error('no server is connected')
      return AppChange.$match(appChange, {
        Add: ({ clientMetadata }) =>
          runOnServer<unknown, unknown>(session, addCatalogApp(clientMetadata)),
        Remove: ({ clientMetadata }) =>
          runOnServer<unknown, unknown>(session, removeCatalogApp(clientMetadata)),
      })
    },
    onError: (failure) => {
      if (isSignInRefused(failure)) expire()
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: setUpAppsQueryKey(session?.serverUrl ?? '') }),
  })
}

const decodeCatalog = Schema.decodeUnknownSync(AppCatalog.Catalog)

/** The apps that come with the server at `serverUrl`, from its own `GET /apps`, which needs no sign-in. */
const fetchServerCatalog = async (
  serverUrl: string,
  signal: AbortSignal
): Promise<AppCatalog.Catalog> => {
  const response = await fetch(`${serverUrl}/apps`, { credentials: 'omit', signal })
  // A server from before it had a catalog of its own.
  if (response.status === 404) return []
  if (!response.ok) throw new Error(`GET /apps answered ${response.status}`)
  return decodeCatalog(await response.json())
}

/** The apps that come with the connected server, and whether they are still being read. */
interface ServerApps {
  /** None while no server is connected, or when they can't be read: the public catalog is whole without them. */
  readonly serverApps: AppCatalog.Catalog
  readonly isLoading: boolean
}

/**
 * The apps that come with the connected server. Reading them needs no sign-in,
 * so they stay when the page's has expired.
 */
const useServerApps = (): ServerApps => {
  const { connection } = useServerConnection()
  const serverUrl = ServerConnection.$match(connection, {
    NotConnected: () => '',
    Connected: ({ session }) => session.serverUrl,
    Expired: ({ serverUrl: expiredServerUrl }) => expiredServerUrl,
  })
  const { data, isLoading } = useQuery({
    queryKey: ['server-catalog', serverUrl],
    enabled: serverUrl !== '',
    queryFn: ({ signal }) => fetchServerCatalog(serverUrl, signal),
    retry: false,
  })
  return { serverApps: data ?? [], isLoading }
}

export { AppChange, useChangeApp, useServerApps, useSetUpApps }
