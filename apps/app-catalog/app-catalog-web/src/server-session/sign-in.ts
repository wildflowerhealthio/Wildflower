/**
 * Signing the App Catalog in to a server: the SMART sign-in of
 * `authorization-core/smart-client`, started by a launch or by the reader
 * picking a server, and picked up again when the browser comes back.
 *
 * The access token lives in the {@link ServerSession} the page holds in memory
 * and dies with the tab, as
 * `slices/authorization/docs/Auth Token Storage Explanation.md` asks of a
 * public page. Only the request in progress, which carries no credential,
 * reaches `sessionStorage`.
 */

import {
  beginSignInAt,
  BrowserSignIn,
  type ClientRegistration,
  completeSignIn,
  type DiscoveredSmartServer,
  discoverSmartServer,
  peekRetainedSignInRequest,
  redirectUriForRoute,
  type SignInError,
  type SignInWindow,
} from '@wildflowerhealthio/authorization-core/smart-client'
import type { Either } from 'effect'
import { Data, Duration, Effect, Option } from 'effect'

import {
  APP_CATALOG_CLIENT_ID,
  APP_CATALOG_SCOPE,
  REGISTERED_REDIRECT_URI,
  RETAINED_SIGN_IN_REQUEST_KEY,
} from './registration.ts'

/** The page's session with the server it sets apps up on. */
interface ServerSession {
  /** The server's FHIR base. */
  readonly serverUrl: string
  /** The base of the authorization API the server advertises (`…/authorization/`). */
  readonly authorizationApiUrl: string
  readonly accessToken: string
}

/** Why a sign-in failed, for the reader, and the server it was to, where that is known. */
interface SignInProblem {
  readonly reason: string
  readonly serverUrl: Option.Option<string>
}

/** The server can't have apps set up on it from here. */
class AppsCannotBeSetUp extends Data.TaggedError('AppsCannotBeSetUp')<{
  readonly reason: string
}> {}

const NOT_A_WILDFLOWER_SERVER =
  'This isn’t a Wildflower server, so apps can’t be added to it from here.'

const NO_AUTHORIZATION_API =
  'This server doesn’t say where apps are added, so they can’t be added to it from here. It may need an update.'

/** How long a server gets to answer before the page goes on without it. */
const SERVER_TIMEOUT = Duration.seconds(20)

const TOOK_TOO_LONG = 'It took too long to answer.'

/** For a sign-in nothing can call off, such as the one a load starts by itself. */
const NEVER_CALLED_OFF = new AbortController().signal

/** The authorization API `discovered` advertises, which apps are added and removed through. */
const authorizationApiOf = (
  discovered: DiscoveredSmartServer
): Effect.Effect<string, AppsCannotBeSetUp> =>
  discovered.smartServer._tag === 'WildflowerServer'
    ? Effect.orElseFail(
        discovered.wildflowerAuthorizationApi,
        () => new AppsCannotBeSetUp({ reason: NO_AUTHORIZATION_API })
      )
    : Effect.fail(new AppsCannotBeSetUp({ reason: NOT_A_WILDFLOWER_SERVER }))

/**
 * The App Catalog's registration, returning to `basepath`, the directory the
 * page at `href` is served from. Both halves of a sign-in derive the same one.
 */
const signInRegistration = (href: string, basepath: string): ClientRegistration => ({
  clientId: APP_CATALOG_CLIENT_ID,
  scope: APP_CATALOG_SCOPE,
  redirectUri: redirectUriForRoute(href, '/', basepath) ?? REGISTERED_REDIRECT_URI,
})

/** What one sign-in carries: the launch the page was opened with, if any, and the route to come back to. */
interface SignInStart {
  readonly launch?: string | undefined
  /**
   * `consent` asks the server to show again what this browser may not do,
   * with the way to ask for it: without it, a server that has shown that
   * once signs the page in as before, without asking.
   */
  readonly prompt?: 'consent' | undefined
  readonly returnTo: string
}

/**
 * Starts signing `page` in to `serverUrl`: the address to leave for, or why it
 * can't start. A server apps can't be set up on is refused here, before the
 * reader is sent anywhere.
 *
 * Aborting `calledOff` before it is done stops it where it is, so a start no
 * longer wanted doesn't go on to write its request in progress over a later
 * one's; the promise then rejects.
 */
const startSignIn = (
  page: SignInWindow,
  basepath: string,
  serverUrl: string,
  signInStart: SignInStart,
  calledOff: AbortSignal = NEVER_CALLED_OFF
): Promise<Either.Either<string, string>> =>
  Effect.gen(function* () {
    const discovered = yield* discoverSmartServer(serverUrl)
    yield* authorizationApiOf(discovered)
    return yield* beginSignInAt(
      discovered,
      signInRegistration(page.location.href, basepath),
      signInStart
    )
  }).pipe(
    Effect.mapError((error: SignInError | AppsCannotBeSetUp) => error.reason),
    Effect.timeoutFail({ duration: SERVER_TIMEOUT, onTimeout: () => TOOK_TOO_LONG }),
    Effect.either,
    Effect.provide(BrowserSignIn.layerFromWindow(page, RETAINED_SIGN_IN_REQUEST_KEY)),
    (signInStarting) => Effect.runPromise(signInStarting, { signal: calledOff })
  )

/** A sign-in the browser came back from without a session: why, and the route it was started from, where that is known. */
interface FailedSignIn {
  readonly signInProblem: SignInProblem
  readonly returnTo: string | undefined
}

/** A sign-in the browser came back from: the session, and the route it was started from. */
interface FinishedSignIn {
  readonly session: ServerSession
  readonly returnTo: string | undefined
}

/**
 * Finishes the sign-in `search` returns from: `None` when this load is no
 * return from a server.
 */
const finishSignIn = (
  page: SignInWindow,
  basepath: string,
  search: string
): Promise<Either.Either<Option.Option<FinishedSignIn>, FailedSignIn>> =>
  Effect.gen(function* () {
    // Read first: finishing drops the request in progress, which alone says
    // which server a failed sign-in was to, and from which route.
    const started = yield* peekRetainedSignInRequest.pipe(Effect.orElseSucceed(() => Option.none()))
    const serverUrl = Option.map(started, ({ smartServer }) => smartServer.fhirBaseUrl)
    const startedFrom = Option.getOrUndefined(started)?.returnTo
    const failedFor = (reason: string): FailedSignIn => ({
      signInProblem: { reason, serverUrl },
      returnTo: startedFrom,
    })
    return yield* completeSignIn(search, signInRegistration(page.location.href, basepath)).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.succeedNone,
          onSome: ({ accessToken, returnTo, smartServer }) =>
            discoverSmartServer(smartServer.fhirBaseUrl).pipe(
              Effect.flatMap(authorizationApiOf),
              Effect.map((authorizationApiUrl) =>
                Option.some({
                  session: { serverUrl: smartServer.fhirBaseUrl, authorizationApiUrl, accessToken },
                  returnTo,
                })
              )
            ),
        })
      ),
      Effect.mapError((error: SignInError | AppsCannotBeSetUp) => failedFor(error.reason)),
      Effect.timeoutFail({
        duration: SERVER_TIMEOUT,
        onTimeout: () => failedFor(TOOK_TOO_LONG),
      })
    )
  }).pipe(
    Effect.either,
    Effect.provide(BrowserSignIn.layerFromWindow(page, RETAINED_SIGN_IN_REQUEST_KEY)),
    Effect.runPromise
  )

export { finishSignIn, startSignIn }
export type { FailedSignIn, FinishedSignIn, ServerSession, SignInProblem, SignInStart }
