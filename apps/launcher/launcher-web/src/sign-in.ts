/**
 * The web entry's OAuth client registration, and both halves of its sign-in.
 *
 * `main-web` signs in with the **SMART standalone launch** in
 * `authorization-core/smart-client` — the same PKCE redirect flow the server-docs
 * console runs (`apps/server-docs-web/src/main.ts`), against whichever
 * server `?server=` names. Opened with a SMART launch instead (`?iss=`, with
 * the EHR's `launch` when there is one, as the base opens a server's
 * launcher), it signs in to the server `iss` names, carrying that `launch`
 * (see {@link EhrLaunch}). It is the fitting flow for this entry for the same
 * reason it fits the console: the page is cross-origin to its API server, so it
 * holds a bearer in memory, and the
 * reader is already looking at the browser that must approve the grant. It is
 * the launcher's only sign-in: a 401 or a step-up sends the reader back to the
 * landing to run it again (`session/sign-in-again.ts`).
 *
 * What is left here is only what is this entry's own: the registered values
 * below, and the two thin wrappers that fold the flow's error channel into a
 * {@link SignInStep}. The impure wiring is `BrowserSignIn.layerFromWindow`'s
 * ({@link signInLayer}); the requested scopes are this entry's own,
 * {@link LAUNCHER_SCOPE}.
 *
 * Nothing here navigates or touches the DOM: {@link startSignIn} yields
 * the URL to leave for and {@link finishSignIn} reads a query string, so
 * both are drivable from a test with a stub `Window`. The one Effect boundary is
 * inside each of them — every failure arrives as a reader-facing `reason` on a
 * {@link SignInStep}, never as a rejection.
 *
 * ## Token custody
 *
 * The access token is never written anywhere by this module. It goes into the
 * in-memory `BearerAuthStateStore` and dies with the tab, the policy
 * `slices/authorization/docs/Auth Token Storage Explanation.md` sets for a bearer a
 * public page holds. The only thing that reaches `sessionStorage` is the
 * retained sign-in request, which carries no credential — and which is also how the auth gate's
 * `?returnTo=` survives the round trip (see {@link returnToOnPage}).
 */

import {
  beginSignIn,
  BrowserSignIn,
  completeSignIn,
  peekRetainedSignInRequest,
  redirectUriForRoute,
  searchWithServerUrl,
  SERVER_QUERY_PARAM,
  type ClientRegistration,
  type Session,
  type SignInError,
  type SignInOptions,
  type SignInServices,
  type SignInWindow,
} from '@wildflowerhealthio/authorization-core/smart-client'
import type { BearerSession } from '@wildflowerhealthio/authorization-react'
import { decodeFhirBaseUrl, isInProcessBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  AuthedUntil,
  type AuthState,
  AuthedExpiryUnknown,
  Unauthed,
} from '@wildflowerhealthio/react-kitchen-sink'
import type { InProcessServer } from '@wildflowerhealthio/smart-app-react'
import { Effect, type Layer, Option } from 'effect'

import { ServerKind } from './session/server-kind.ts'

/**
 * The `client_id` the web entry authorizes as: a random id
 * (`openssl rand -hex 16`), seeded by the authorization server migration
 * `0012_seed_wildflower_react_client` and re-keyed by
 * `0026_rekey_launcher_client`. The migrations are the authority and this is
 * the browser-side reading of them: a
 * value that drifts from the row fails the flow at `/oauth/authorize` rather
 * than degrading quietly.
 *
 * Deliberately **not** the host app's client (`WILDFLOWER_HOST_APP_CLIENT_ID`). The
 * host app's client has a fixed registration with no redirect URIs and is the one
 * client `/oauth/authorize` refuses to trust on first use, so it cannot carry an
 * authorization-code redirect from a browser page at all — see 0012's header.
 */
const CLIENT_ID = '03a513940b52f8c2649a5366d1a26d19'

/**
 * The scopes the launcher asks for, and the seeded client's `allowed_scopes`,
 * element for element (`0032_narrow_launcher_client_scopes`, whose header
 * traces each one to the calls that need it). The client is trusted on first
 * use, so an approval widens its row to whatever is asked for: this string is
 * what bounds it. `authorization-server-rust`'s `db/clients.rs` reads this
 * file and pins the row to it.
 *
 * - `launch` carries the EHR launch a SMART launch opens the page with;
 * - `launch/patient` asks a plain SMART server for the patient Home launches
 *   apps with;
 * - `wildflower/launch` launches an app from Home (HALO's `$set-context`);
 * - `system/*.cruds` and `wildflower/*.cruds` cover what Home and Settings
 *   read and change, and are the most the launcher's consent prompts can
 *   approve and its launches can delegate: both require the launcher's own
 *   token to cover the other app's resource scopes, whichever app that is.
 */
const LAUNCHER_SCOPE = 'launch launch/patient wildflower/launch system/*.cruds wildflower/*.cruds'

/**
 * The route a sign-in returns to: the app root. A fixed route rather than the
 * page's own directory (what the server-docs console derives): this is a
 * single-page app on browser history, so the directory is whichever section the
 * reader was in when they clicked sign in, and only one of those could ever be
 * the registered value. The root is also the one address every static host
 * serves as a real file, so the callback needs no 404 redirect to reach the app.
 * Where the reader was headed rides the retained sign-in request instead (see
 * {@link returnToOnPage}).
 *
 * `main-web.tsx` redeems the code **before** it mounts the router, then settles
 * on that return path, which is usually behind the `_auth` gate — a router
 * mounted first would find the store still unauthed and bounce to the landing
 * while the token was in flight.
 *
 * Resolved under the **served base** the caller passes to {@link
 * signInRegistration} (the router's basepath), not the bare origin: on a subpath
 * deploy (a PR preview's `/pr-<n>/`) the route returns there
 * the same way the router resolves it — see {@link REGISTERED_REDIRECT_URI}.
 */
const POST_SIGN_IN_ROUTE = '/'

/**
 * The redirect URI of the **published** web build, on the launcher's own
 * origin, and the first entry of the seeded row
 * (`0037_add_app_origin_redirect_uris`). Every other
 * copy derives its own from where it is served; this is the fallback for a page
 * whose address a sign-in must not return to at all, which is unreachable from a
 * browser actually running this build.
 *
 * It MUST equal the row's entry, which is matched by exact string equality. The
 * production copy is served at the root of `https://launcher.wildflowerhealth.io`,
 * so its base-aware derivation (see {@link POST_SIGN_IN_ROUTE}) yields exactly
 * this value and the sign-in returns silently. A PR preview served under
 * `/pr-<n>/` derives its own `…/pr-<n>/` — correct for where
 * it is, but unregistered, so it completes through the consent prompt's "this
 * app is asking to return somewhere new" warning instead.
 */
const REGISTERED_REDIRECT_URI = 'https://launcher.wildflowerhealth.io/'

/**
 * The `sessionStorage` key this entry's retained sign-in request lives at,
 * namespaced because this build shares the flow with the server-docs console
 * and Wildflower Authorization. A key chosen without the namespace would be
 * one key for all of them on any origin that served two, and one tab's return
 * leg could consume a request the other was waiting on. The stored key keeps
 * its `pending-authorization` spelling, so a sign-in that is away across a
 * deploy still finds its request when it comes back.
 */
const RETAINED_SIGN_IN_REQUEST_KEY = 'launcher-web.pending-authorization'

/** The query parameter the auth gate preserves the originally-requested path in. */
const RETURN_TO_PARAM = 'returnTo'

/**
 * The landing's query parameter asking its sign-in to show the server's limited
 * page again, as OpenID Connect's `prompt=consent`. Request access sets it (see
 * `session/sign-in-again.ts`), so a browser whose session holds less than the
 * launcher asks for can ask the Owner to widen it, even after it went on past
 * that page before.
 */
const PROMPT_PARAM = 'prompt'

/**
 * The outcome of a sign-in step that can fail with something worth showing the
 * reader. Both halves of the flow fail with a {@link SignInError}, and every
 * variant carries a `reason` written for a reader, so one shape renders them
 * all and neither half needs a `catch`.
 */
type SignInStep<A> =
  | { readonly tag: 'Ok'; readonly value: A }
  | { readonly tag: 'Failed'; readonly reason: string }

/**
 * This entry's registration, returning to the page at `href`.
 *
 * `basePath` is the served base (the router's basepath) the redirect returns
 * under; it defaults to the origin root. Both legs must pass the same value, so
 * the outbound `redirect_uri` and the one re-derived on the callback match: the
 * caller reads it at the app root, which is stable across the round trip (the
 * landing on the way out; the base the 404 redirect lands on when the code
 * comes back). See {@link POST_SIGN_IN_ROUTE}.
 */
const signInRegistration = (href: string, basePath = '/'): ClientRegistration => ({
  clientId: CLIENT_ID,
  scope: LAUNCHER_SCOPE,
  redirectUri: redirectUriForRoute(href, POST_SIGN_IN_ROUTE, basePath) ?? REGISTERED_REDIRECT_URI,
})

/**
 * The sign-in services of `page`, its retained sign-in request kept at
 * {@link RETAINED_SIGN_IN_REQUEST_KEY}.
 */
const signInLayer = (page: SignInWindow): Layer.Layer<SignInServices> =>
  BrowserSignIn.layerFromWindow(page, RETAINED_SIGN_IN_REQUEST_KEY)

/** A sign-in Effect's outcome as a {@link SignInStep}: its failure channel folded in. */
const stepOf = <A, R>(
  effect: Effect.Effect<A, SignInError, R>
): Effect.Effect<SignInStep<A>, never, R> =>
  Effect.match(effect, {
    onSuccess: (value): SignInStep<A> => ({ tag: 'Ok', value }),
    onFailure: (error: SignInError): SignInStep<A> => ({ tag: 'Failed', reason: error.reason }),
  })

/**
 * Start a sign-in against `serverUrl` from `page`, served under `basePath`,
 * yielding the authorization URL for the caller to navigate to.
 * `options.returnTo` (raw, from {@link returnToOnPage}) rides the
 * retained sign-in request and comes back as the redeemed session's `returnTo`.
 * `options.launch` is the {@link EhrLaunch}'s token when the sign-in is to the
 * server the page was launched against; without it the sign-in is a standalone
 * launch. `options.prompt` (from {@link promptOnPage}) asks the server to show
 * its limited page again. The retained sign-in request is written before the URL comes
 * back, so a caller cannot leave on a flow whose verifier was never saved.
 *
 * It discovers at `serverUrl`, the FHIR base for a Wildflower server and a
 * plain SMART server alike (`beginSignIn`). A server inside the page has no
 * sign-in: it yields this page's own URL, naming that server, and the boot
 * opens it.
 */
const startSignIn = (
  serverUrl: string,
  page: SignInWindow,
  basePath: string,
  options: SignInOptions = {}
): Promise<SignInStep<string>> =>
  isInProcessBaseUrl(decodeFhirBaseUrl(serverUrl))
    ? Promise.resolve({ tag: 'Ok', value: `${basePath}${searchWithServerUrl('', serverUrl)}` })
    : stepOf(
        beginSignIn(serverUrl, signInRegistration(page.location.href, basePath), options)
      ).pipe(Effect.provide(signInLayer(page)), Effect.runPromise)

/**
 * The SMART EHR launch this page load was opened with — by the base opening a
 * server's launcher at `?iss=…&launch=…` — and the server its `iss` names, in
 * the canonical form `?server=` holds. `main-web`'s boot reads it
 * (`web-entry.ts`'s `ehrLaunchIn`) into an {@link UnsentEhrLaunch}, and the
 * landing signs in to `serverUrl` with `launch` on arrival. The authorization server accepts
 * a launch once and only for a few minutes, so it rides one sign-in and no
 * more.
 */
interface EhrLaunch {
  readonly serverUrl: string
  readonly launch: string
}

/**
 * The page load's {@link EhrLaunch} until a sign-in takes it. `main-web`'s
 * boot makes one per page load, with {@link unsentEhrLaunch}, and the landing
 * takes the launch from it, so the launch goes out on the first sign-in to its
 * server and on no later one, however often the landing remounts: the authorization server
 * accepts a launch once.
 */
interface UnsentEhrLaunch {
  /**
   * The launch, when it is for `serverUrl` and no sign-in has taken it yet,
   * and `undefined` otherwise. Taking it leaves nothing to take.
   */
  readonly takeFor: (serverUrl: string) => string | undefined
}

/** An {@link UnsentEhrLaunch} holding `ehrLaunch`. */
const unsentEhrLaunch = (ehrLaunch: EhrLaunch): UnsentEhrLaunch => {
  let unsent: EhrLaunch | undefined = ehrLaunch
  return {
    takeFor: (serverUrl) => {
      if (unsent?.serverUrl !== serverUrl) return undefined
      const { launch } = unsent
      unsent = undefined
      return launch
    },
  }
}

/**
 * A sign-in that failed on its way back, before the page's tree existed: why,
 * and the server it was signing in to, when this tab's retained sign-in request still
 * named one. `main-web`'s boot points `?server=` back at that server, so the
 * landing offers it again; it is also the server the landing's Local Network
 * Access hint is about.
 */
interface SignInProblem {
  readonly reason: string
  readonly serverUrl: string | undefined
}

/** The outcome of {@link finishSignIn}: a {@link SignInStep} whose failure names its server. */
type FinishedSignIn =
  | { readonly tag: 'Ok'; readonly value: Option.Option<Session> }
  | { readonly tag: 'Failed'; readonly problem: SignInProblem }

/**
 * Finish a sign-in from the query string this page load arrived on: `None` when
 * the load is not a return from the authorization server (the common case), a
 * {@link Session} when it is and the code redeemed, and a {@link SignInProblem}
 * naming the server when it failed. The server is read before `completeSignIn`
 * runs, since it drops the retained sign-in request as soon as it knows this is a return
 * leg. `basePath` is the one {@link startSignIn} was given.
 */
const finishSignIn = (
  search: string,
  page: SignInWindow,
  basePath: string
): Promise<FinishedSignIn> =>
  Effect.gen(function* () {
    // An unreadable store names no server, as `completeSignIn` treats it as
    // an empty one.
    const serverUrl = yield* peekRetainedSignInRequest.pipe(
      Effect.map((retained) =>
        retained.pipe(
          Option.map((request) => request.smartServer.fhirBaseUrl),
          Option.getOrUndefined
        )
      ),
      Effect.orElseSucceed(() => undefined)
    )
    const step = yield* stepOf(
      completeSignIn(search, signInRegistration(page.location.href, basePath))
    )
    return step.tag === 'Ok'
      ? step
      : ({ tag: 'Failed', problem: { reason: step.reason, serverUrl } } as const)
  }).pipe(Effect.provide(signInLayer(page)), Effect.runPromise)

/**
 * The session a page load opens the app with: what `main-web`'s boot sets the
 * app up from. A server inside the page has one too, though nobody signs in to
 * it.
 */
interface ServerSession extends BearerSession {
  /** The bearer's lifetime; `undefined` when the server reported none, or issued no bearer. */
  readonly expiresInSeconds: number | undefined
  /** The in-app path to open, unsanitised; `undefined` when none was named. */
  readonly returnTo: string | undefined
  readonly serverKind: ServerKind
}

/** The {@link ServerSession} a redeemed sign-in opens the app with. */
const serverSessionFor = (session: Session): ServerSession => ({
  serverUrl: session.smartServer.fhirBaseUrl,
  bearer: session.accessToken,
  expiresInSeconds: session.expiresInSeconds,
  returnTo: session.returnTo,
  serverKind: serverKindForSession(session),
})

/** The {@link ServerSession} on `server`, which is open: it issues no bearer, and nothing ends it. */
const inProcessServerSession = (server: InProcessServer): ServerSession => ({
  serverUrl: server.fhirBaseUrl,
  bearer: undefined,
  expiresInSeconds: undefined,
  returnTo: undefined,
  serverKind: ServerKind.InProcess(server),
})

/**
 * The auth signal a redeemed `session` publishes, given the current time in unix
 * seconds.
 *
 * A reported lifetime becomes `AuthedUntil`, so `isFreshlyAuthed` can tell a
 * lapsed session from a live one. A response that reports none (RFC 6749 leaves
 * `expires_in` optional; the authorization server always sends it) becomes
 * `AuthedExpiryUnknown` rather than an `AuthedUntil` carrying an invented
 * `exp`, which would claim a freshness nothing established.
 */
const authStateForSession = (
  session: Pick<ServerSession, 'expiresInSeconds'>,
  nowSeconds: number
): AuthState =>
  session.expiresInSeconds === undefined
    ? AuthedExpiryUnknown()
    : AuthedUntil({ exp: nowSeconds + session.expiresInSeconds })

/**
 * The {@link ServerKind} a redeemed `session` signed in to: a Wildflower server
 * when its configuration listed the Wildflower capability, otherwise a plain
 * SMART server, with the FHIR base the token is for and the patient the token
 * response put in context.
 */
const serverKindForSession = (session: Session): ServerKind => {
  const { smartServer } = session
  return smartServer._tag === 'WildflowerServer'
    ? ServerKind.Wildflower()
    : ServerKind.PlainSmart({ fhirBaseUrl: smartServer.fhirBaseUrl, patient: session.patient })
}

/**
 * Return the store to `Unauthed` when the token's reported lifetime runs out.
 *
 * The bearer lives in page memory only and is never refreshed, so a lapsed
 * token would 401 every request it was attached to — silently. Flipping the
 * signal at `exp` (which also drops the bearer — see `makeBearerAuthStateStore`)
 * sends the next authed navigation back to the landing rather than into a
 * 401 loop. A response that reported no lifetime gets no timer, matching
 * {@link authStateForSession}'s `AuthedExpiryUnknown`.
 *
 * Mirrors `scheduleExpiryNotice` in `apps/server-docs-web/src/main.ts`.
 * Returns a canceller: this entry signs in once per page load, so it is here for
 * symmetry and tests rather than a re-arm.
 */
const scheduleExpiry = (
  setAuthState: (signal: AuthState) => void,
  expiresInSeconds: number | undefined
): (() => void) => {
  if (expiresInSeconds === undefined) return () => {}
  const timer = setTimeout(
    () => {
      setAuthState(Unauthed())
    },
    Math.max(0, expiresInSeconds * 1000)
  )
  return () => {
    clearTimeout(timer)
  }
}

/**
 * The `?returnTo=` the auth gate left on the page at `href` — where the reader
 * was headed when it bounced them to the landing — or `undefined` when it names
 * none. Raw: the SMART redirect returns to the app root with no query, so this
 * is handed to {@link startSignIn} to ride the retained sign-in request, and `main-web`
 * sanitises what comes back before navigating.
 */
const returnToOnPage = (href: string): string | undefined => {
  const returnTo = new URL(href).searchParams.get(RETURN_TO_PARAM)
  return returnTo === null || returnTo === '' ? undefined : returnTo
}

/**
 * `consent` when the page at `href` carries `?prompt=consent` (see
 * {@link PROMPT_PARAM}), for its sign-in to ask the server to show its limited
 * page again; `undefined` for any other value or none.
 */
const promptOnPage = (href: string): 'consent' | undefined =>
  new URL(href).searchParams.get(PROMPT_PARAM) === 'consent' ? 'consent' : undefined

/**
 * The in-app URL to settle on after a redeemed sign-in: the (already sanitised)
 * `returnTo`, with no `?server=`.
 *
 * `?server=` only picks the server a sign-in goes to. Once the session is
 * redeemed, the session keeps its server in the tab's `sessionStorage`
 * instead (see `web-entry.ts`'s `chosenServerUrl`), so the
 * parameter comes out of the address bar. The root route only carries forward
 * a `server` that is already in the URL, so later navigations don't add it
 * back. `returnTo` may bring its own query and hash (the gate keeps the whole
 * path it bounced, including the `server` it carried), so only `server` is
 * removed from that query and the rest is kept. Any `?code=`/`?state=` from the
 * callback is dropped because the URL is rebuilt from the return path, not from
 * the address the browser arrived on.
 */
const postSignInUrl = (returnTo: string, origin: string): string => {
  const url = new URL(returnTo, origin)
  url.searchParams.delete(SERVER_QUERY_PARAM)
  return `${url.pathname}${url.search}${url.hash}`
}

export {
  authStateForSession,
  CLIENT_ID,
  finishSignIn,
  inProcessServerSession,
  LAUNCHER_SCOPE,
  RETAINED_SIGN_IN_REQUEST_KEY,
  postSignInUrl,
  POST_SIGN_IN_ROUTE,
  PROMPT_PARAM,
  promptOnPage,
  REGISTERED_REDIRECT_URI,
  RETURN_TO_PARAM,
  returnToOnPage,
  scheduleExpiry,
  serverKindForSession,
  serverSessionFor,
  signInRegistration,
  startSignIn,
  unsentEhrLaunch,
}
export type { EhrLaunch, FinishedSignIn, ServerSession, SignInProblem, SignInStep, UnsentEhrLaunch }
