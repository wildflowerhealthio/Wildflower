import { FetchHttpClient, type HttpClient } from '@effect/platform'
import {
  isAuthorizationResponse,
  searchWithoutAuthorizationResponse,
  type SignInWindow,
} from '@wildflowerhealthio/authorization-core/smart-client'
import { decodeFhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { unknownErrorToString } from '@wildflowerhealthio/kitchen-sink'
import {
  EMPTY_SERVER,
  type InProcessServer,
  inProcessServerAt,
} from '@wildflowerhealthio/smart-app-react'
import { type Cause, DateTime, Effect, type Layer, Option } from 'effect'

import type { AccessRecords } from './in-process-authorization-server.ts'
import type { LandingProps, LandingSignIn } from './landing.tsx'
import { searchWithServerUrl, serverUrlFromSearch } from './server-param.ts'
import {
  finishSignIn,
  inAppReturnPath,
  startSignIn,
  type ServerSession,
  type SignInProblem,
} from './sign-in.ts'

/** The slice of `window` the boot reads and rewrites; a real `Window` satisfies it. */
interface BootPage extends SignInWindow {
  readonly location: SignInWindow['location'] & Pick<Location, 'pathname' | 'search' | 'assign'>
  readonly history: Pick<History, 'replaceState'>
}

/** What the page shows once booted: the signed-in app, or the landing. */
type Boot =
  | {
      readonly tag: 'SignedIn'
      readonly session: ServerSession
      /** What answers the session's requests. */
      readonly transport: Layer.Layer<HttpClient.HttpClient>
      /** The server inside the page the session is with; `None` for one on the network. */
      readonly inProcessServer: Option.Option<InProcessServer>
    }
  | { readonly tag: 'SignedOut'; readonly landing: Omit<LandingProps, 'aboveFooter'> }

/**
 * `route` (an in-app path such as `/approved/abc`) under the served
 * `basepath`, as the address bar needs it.
 *
 * @example underBasepath('/pr-7/', '/approved/abc') // '/pr-7/approved/abc'
 */
const underBasepath = (basepath: string, route: string): string =>
  `${basepath.replace(/\/$/, '')}${route}`

/**
 * The in-app route `pathname` names under `basepath`, when it is a route
 * other than the app root: where a reader who opened a deep link before
 * signing in was headed.
 */
const deepRouteOf = (pathname: string, basepath: string): string | undefined => {
  if (!pathname.startsWith(basepath)) return undefined
  const route = `/${pathname.slice(basepath.length)}`
  return route === '/' ? undefined : route
}

/** The server inside the page `serverUrl` addresses; `None` when that is a server on the network. */
const inProcessServerNamed = (serverUrl: string): Option.Option<InProcessServer> =>
  inProcessServerAt(decodeFhirBaseUrl(serverUrl))

/**
 * The browser's {@link LandingSignIn}: a sign-in from the landing returns to
 * the app root under `basepath`, carrying `returnTo` in the retained sign-in request.
 * A server inside the page opens at the app root: it holds none of the grants
 * a deep link to another server names.
 */
const browserLandingSignIn = (
  page: BootPage,
  basepath: string,
  returnTo: string | undefined
): LandingSignIn => ({
  start: (serverUrl) =>
    Option.match(inProcessServerNamed(serverUrl), {
      onNone: () => startSignIn(serverUrl, page, basepath, { returnTo }),
      onSome: ({ fhirBaseUrl }) =>
        Promise.resolve({
          tag: 'Ok',
          value: `${basepath}${searchWithServerUrl('', fhirBaseUrl)}`,
        }),
    }),
  rememberServer: (serverUrl) => {
    page.history.replaceState(
      null,
      '',
      `${page.location.pathname}${searchWithServerUrl(page.location.search, serverUrl)}`
    )
  },
  leave: (url) => {
    page.location.assign(url)
  },
})

/** The landing over `page` as it stands, with why the last sign-in failed, if it did. */
const signedOut = (
  page: BootPage,
  basepath: string,
  bootSignInProblem: SignInProblem | undefined
): Boot => ({
  tag: 'SignedOut',
  landing: {
    arrivalServerUrl: serverUrlFromSearch(page.location.search),
    bootSignInProblem,
    pageIsSecure: page.location.protocol === 'https:',
    signIn: browserLandingSignIn(page, basepath, deepRouteOf(page.location.pathname, basepath)),
  },
})

/** What the empty server starts with. */
const NO_ACCESS_RECORDS: AccessRecords = { grants: [], clients: [], browserSessions: [] }

/** The demo's records as of now. Their code loads only now. */
const loadDemoAccessRecords: Effect.Effect<AccessRecords, Cause.UnknownException> = Effect.gen(
  function* () {
    const { demoAccessRecordsAt } = yield* Effect.tryPromise(
      () => import('./demo-access-records.ts')
    )
    return demoAccessRecordsAt(yield* DateTime.now)
  }
)

/**
 * A new `server`, as the transport that reaches it, holding the demo's records
 * or none. Its code loads only now.
 */
const openInProcessServer = (
  server: InProcessServer
): Effect.Effect<Layer.Layer<HttpClient.HttpClient>, Cause.UnknownException> =>
  Effect.gen(function* () {
    const { openAuthorizationServer } = yield* Effect.tryPromise(
      () => import('./in-process-authorization-server.ts')
    )
    return openAuthorizationServer(
      server === EMPTY_SERVER ? NO_ACCESS_RECORDS : yield* loadDemoAccessRecords
    )
  })

/**
 * Boot the page on `server`: signed in with no token, or the landing saying
 * why the server didn't open, at the app root with no `?iss=`. The menu's own
 * row for that server is the way to try again.
 */
const bootInProcessServer = (
  server: InProcessServer,
  page: BootPage,
  basepath: string
): Promise<Boot> =>
  openInProcessServer(server).pipe(
    Effect.match({
      onSuccess: (transport): Boot => ({
        tag: 'SignedIn',
        session: {
          serverUrl: server.fhirBaseUrl,
          // The same address for either server: the transport reaches only this one.
          authorizationApiUrl: new URL('/authorization/', server.fhirBaseUrl).href,
          accessToken: Option.none(),
          returnTo: undefined,
        },
        transport,
        inProcessServer: Option.some(server),
      }),
      onFailure: ({ error }) => {
        page.history.replaceState(null, '', basepath)
        return signedOut(page, basepath, {
          reason: `${server.copy.didNotOpen}: ${unknownErrorToString(error)}`,
          serverUrl: undefined,
        })
      },
    }),
    Effect.runPromise
  )

/**
 * Boot the page: open the server inside the page that `?iss=` names, or redeem
 * the sign-in this load returned with, if any, and settle the address bar.
 *
 * - **On a server inside the page**: the app opens on a new one at the route
 *   in the URL, which stays as it is, so a reload opens another. One whose
 *   code doesn't load leaves the reader on the menu.
 * - **Signed in**: the URL becomes the route the sign-in was started from
 *   (the app root by default) with `?iss=` naming the server, so a reload or a
 *   bookmark signs back in to it. The authorization response leaves the URL
 *   with it: the code is single-use.
 * - **Signed out**: a failed return leg takes the authorization response out
 *   of the URL and points `?iss=` back at the server it was to, so the landing
 *   offers it again beside the problem, and does not sign in on arrival. A
 *   deep link opened signed out rides the sign-in as its `returnTo`.
 */
const browserBoot = async (page: BootPage, basepath: string): Promise<Boot> => {
  const returnSearch = page.location.search
  const namedInProcessServer = Option.fromNullable(serverUrlFromSearch(returnSearch)).pipe(
    Option.flatMap(inProcessServerNamed)
  )
  if (Option.isSome(namedInProcessServer)) {
    return bootInProcessServer(namedInProcessServer.value, page, basepath)
  }

  const finished = await finishSignIn(returnSearch, page, basepath)
  if (finished.tag === 'Ok' && Option.isSome(finished.value)) {
    const session = finished.value.value
    page.history.replaceState(
      null,
      '',
      `${underBasepath(basepath, inAppReturnPath(session.returnTo))}${searchWithServerUrl('', session.serverUrl)}`
    )
    return {
      tag: 'SignedIn',
      session,
      transport: FetchHttpClient.layer,
      inProcessServer: Option.none(),
    }
  }

  const bootSignInProblem = finished.tag === 'Failed' ? finished.problem : undefined
  if (isAuthorizationResponse(returnSearch)) {
    const withoutResponse = searchWithoutAuthorizationResponse(returnSearch)
    const failedServerUrl = bootSignInProblem?.serverUrl
    page.history.replaceState(
      null,
      '',
      `${page.location.pathname}${
        failedServerUrl === undefined
          ? withoutResponse
          : searchWithServerUrl(withoutResponse, failedServerUrl)
      }`
    )
  }

  return signedOut(page, basepath, bootSignInProblem)
}

export { browserBoot, deepRouteOf, underBasepath }
export type { Boot, BootPage }
