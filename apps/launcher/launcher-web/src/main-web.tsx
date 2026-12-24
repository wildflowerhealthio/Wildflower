import { createBrowserHistory } from '@tanstack/react-router'
import '@wildflowerhealthio/react-tundraish/styles'
// The shared chrome's layout tokens, which the landing page's header, footer
// and `AppLanding` read. `branding-react`'s entry imports this stylesheet
// itself; naming it here too (one module, so one copy) puts it ahead of this
// app's own `global.css`, after the design system it builds on.
import '@wildflowerhealthio/branding-react/styles.css'
import {
  isAuthorizationResponse,
  searchAfterArrivingLaunch,
} from '@wildflowerhealthio/authorization-core/smart-client'
import {
  makeAwaitLandingAuthReady,
  makeBearerAuthStateStore,
  sanitizeReturnTo,
} from '@wildflowerhealthio/authorization-react'
import { basenameOf, restoreRedirectedUrl } from '@wildflowerhealthio/branding-core'
import { addOsColorSchemeListener } from '@wildflowerhealthio/react-tundraish'
import { consentedTelemetryLayer, redactServerHost } from '@wildflowerhealthio/telemetry-web'
import { Option } from 'effect'
import type { JSX } from 'react'
import './styles/global.css'
import { buildAppTree, mountAtRoot } from './app-root.tsx'
import { ConsentedEntryRoot } from './session/consented-entry-root.tsx'
import { ServerKind } from './session/server-kind.ts'
import {
  authStateForSession,
  finishSignIn,
  postSignInUrl,
  scheduleExpiry,
  unsentEhrLaunch,
} from './sign-in.ts'
import {
  chosenServerUrl,
  ehrLaunchIn,
  searchAfterReturnLeg,
  serverSessionAtBoot,
  SIGNED_IN_SERVER_KEY,
} from './web-entry.ts'

addOsColorSchemeListener()

// The directory this build is served from, captured as the router's `basepath`.
//
// `base: './'` in `vite.config.web.ts` makes the bundle path-independent, so one
// build serves both its origin's root and a PR preview's `/pr-<n>/`; the
// router still has to be told which, or its root-absolute routes miss under the
// subpath and the app renders its own not-found (what #719's preview hit).
//
// Read here, at the top of the module, because every boot lands on the app root
// — a fresh load of it, or a 404 redirect that bounced there (see below) — so
// `location.pathname` is the served directory. It MUST be read before
// `restoreRedirectedUrl` rewrites a deep redirected route back into the bar,
// after which `basenameOf` would fold that route's own segments into the answer.
const basepath = basenameOf(window.location.pathname)

// Complete a GitHub Pages 404 redirect before anything reads the URL — see
// "The 404 redirect" in `slices/branding/AGENTS.md`. Ahead of both the
// return-leg check, the SMART launch read and the `?server=` read in `boot`.
restoreRedirectedUrl(window)

/** Rewrite the query string, keeping the path this load landed on. */
const replaceSearch = (search: string): void => {
  window.history.replaceState(
    null,
    '',
    `${window.location.pathname}${search}${window.location.hash}`
  )
}

/**
 * Land on where the reader was headed: `returnTo`, the sanitised path the auth
 * gate bounced (or `/home`). The settled URL names no server: the bearer store
 * keeps the session's server in the tab's `sessionStorage` instead (see
 * `postSignInUrl`).
 */
const settleUrlOn = (returnTo: string): void => {
  window.history.replaceState(null, '', postSignInUrl(returnTo, window.location.origin))
}

/**
 * Redeem an authorization code, if this load is a return leg, or read the SMART
 * launch it was opened with, if it is one, then open the server inside the page
 * it is pointed at, if it is, and only then build the app.
 *
 * The order is the point. The flow returns to the app root and settles on the
 * return path (`/home` by default), which sits behind the `_auth` gate, and the
 * bearer store starts `Unauthed` on every load (the token is in page memory
 * only). A router mounted before the exchange settled would run that gate
 * against an empty store and redirect to `/` while the token was still in
 * flight, so the sign-in would appear to fail every time. An ordinary load pays
 * a microtask for this: with no retained sign-in request, `completeSignIn` resolves to
 * `None` without touching the network.
 *
 * `ConsentedEntryRoot` calls this once the visitor has answered the telemetry
 * consent dialog, so nothing here runs before an answer.
 */
const bootApp = async (): Promise<JSX.Element> => {
  const returnSearch = window.location.search
  // The same `basepath` the router gets, so the callback re-derives the exact
  // `redirect_uri` the outbound leg sent from the app root — see `sign-in.ts`.
  const completed = await finishSignIn(returnSearch, window, basepath)

  // The response leaves the URL whatever came of it, or a reload would replay a
  // code that is already spent. A failed one points `?server=` back at its
  // server, so the landing offers it beside the problem.
  if (isAuthorizationResponse(returnSearch)) {
    replaceSearch(
      searchAfterReturnLeg(
        returnSearch,
        completed.tag === 'Failed' ? completed.problem.serverUrl : undefined
      )
    )
  }

  // A load opened with a SMART launch (`?iss=`, and `launch` for an EHR
  // launch — the base opening this server's launcher) is pointed at the server
  // `iss` names, and the launch leaves the URL, read once: a reload must not
  // offer the authorization server a launch it has already spent. The landing signs in to
  // that server on arrival, with the EHR launch. A return leg is never a
  // launch too.
  const arrivalSearch = window.location.search
  const settledSearch = searchAfterArrivingLaunch(arrivalSearch)
  if (settledSearch !== arrivalSearch) replaceSearch(settledSearch)
  const arrivingEhrLaunch = ehrLaunchIn(arrivalSearch)

  // Read once the URL names the server a failed sign-in or a launch was to, so
  // that one beats a server inside the page the tab remembers.
  const serverSession = serverSessionAtBoot(
    completed,
    window.location.search,
    window.sessionStorage
  )
  // The page's session: its server, kept in the tab's `sessionStorage` for a
  // reload or the expiry bounce back to the landing, and its bearer, in page
  // memory only.
  const bearerStore = makeBearerAuthStateStore(window.sessionStorage, SIGNED_IN_SERVER_KEY)
  if (Option.isSome(serverSession)) {
    const { serverUrl, bearer, expiresInSeconds, returnTo } = serverSession.value
    // The server and the bearer are held together first and the signal set
    // second: the store publishes nothing on a write, because a session with no
    // reported lifetime has no honest `exp`. See `authStateForSession`.
    bearerStore.writeSession({ serverUrl, bearer })
    bearerStore.setAuthState(
      authStateForSession({ expiresInSeconds }, Math.floor(Date.now() / 1000))
    )
    // Drop the session back to `Unauthed` when the reported lifetime lapses, so
    // the next authed request redirects to the landing rather than 401-looping.
    scheduleExpiry(bearerStore.setAuthState, expiresInSeconds)
    // Honour the gate's `?returnTo=`, carried across the redirect in the
    // retained sign-in request, sanitised against an open redirect. With none
    // it is `/home`, whose gate sends any but a Wildflower server's session on
    // to `/fhir-home`.
    settleUrlOn(sanitizeReturnTo(returnTo ?? null))
  }

  // Every server this load names is one the reader chose, so its host is
  // redacted from telemetry wherever an event names it: the one a failed
  // sign-in was to, the one the launch was opened for, and the one the session
  // is with or the landing is pointed at. The landing redacts any other it
  // signs in to.
  for (const serverUrl of [
    completed.tag === 'Failed' ? completed.problem.serverUrl : undefined,
    arrivingEhrLaunch?.serverUrl,
    chosenServerUrl(window.location.search, window.sessionStorage),
  ]) {
    if (serverUrl !== undefined) redactServerHost(serverUrl)
  }

  return buildAppTree({
    history: createBrowserHistory(),
    basepath,
    tokenStore: bearerStore,
    // An unauthed reader goes to the landing page at `/`: the reader picks the
    // server there before any sign-in can name one.
    awaitAuthReady: makeAwaitLandingAuthReady(bearerStore.subscribable),
    // Empty until the visitor's answer turns performance on: this page never
    // starts telemetry from the build's env.
    effectTelemetryLayer: consentedTelemetryLayer,
    // With no session the load starts signed out and the auth-gated routes are
    // out of reach. A reload drops the session, and boot or the landing opens
    // it again, so the kind is found again rather than remembered.
    serverKind: serverSession.pipe(
      Option.map(({ serverKind }) => serverKind),
      Option.getOrElse(() => ServerKind.Wildflower())
    ),
    ...(completed.tag === 'Failed' ? { signInProblem: completed.problem } : {}),
    // When this load's sign-in redeemed, so a 401 on its fresh token stops on
    // the landing rather than signing straight back in to the same 401.
    ...(completed.tag === 'Ok' && Option.isSome(completed.value) ? { signedInAt: Date.now() } : {}),
    // The EHR launch the landing signs in with on arrival, when this load
    // was opened with one: held once for the page load, so a landing that
    // mounts again cannot offer it twice.
    ...(arrivingEhrLaunch === undefined ? {} : { ehrLaunch: unsentEhrLaunch(arrivingEhrLaunch) }),
  })
}

// The consent dialog first; the answer starts telemetry and then boots the app.
mountAtRoot(<ConsentedEntryRoot bootApp={bootApp} />)
