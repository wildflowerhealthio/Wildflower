import { createFileRoute, useNavigate } from '@tanstack/react-router'
import {
  insecureTargetReason,
  searchWithServerUrl,
} from '@wildflowerhealthio/authorization-core/smart-client'
import { basenameOf } from '@wildflowerhealthio/branding-core'
import { AppLandingPage } from '@wildflowerhealthio/branding-react'
import { withLocalNetworkAccessHint } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  isAuthed,
  useSubscribable,
  useAuthStateSubscribable,
} from '@wildflowerhealthio/react-kitchen-sink'
import { serverPresetGroupsFor } from '@wildflowerhealthio/smart-app-core'
import { ConnectMenu, IN_PROCESS_SERVER_PRESET_GROUPS } from '@wildflowerhealthio/smart-app-react'
import { redactServerHost } from '@wildflowerhealthio/telemetry-web'
import { type JSX, useEffect } from 'react'

import type { RouterContext } from '../router-context.ts'
import {
  promptOnPage,
  returnToOnPage,
  startSignIn,
  type SignInProblem,
  type SignInStep,
  type UnsentEhrLaunch,
} from '../sign-in.ts'
import { chosenServerUrl } from '../web-entry.ts'

/**
 * Record `serverUrl` as this page's target without reloading.
 *
 * `?server=` is what the landing reads to choose its server (`web-entry.ts`'s
 * `chosenServerUrl`), so it has to be in the URL — but a reload is not needed
 * to get there and would only throw away the page mid-action. It does not
 * survive the sign-in round trip, and does not need to: the registered
 * redirect carries no query, and the redeemed session's server is kept with
 * its bearer, in the tab's `sessionStorage`, leaving `?server=` out of the
 * settled URL.
 *
 * The current `pathname` is kept, not replaced with `/`: this build may be
 * served under a subpath (a PR preview's `/pr-<n>/`), so a
 * hardcoded root would move the reader off the app onto the origin root and
 * point `?server=` at a page that is not this app.
 */
const rememberServer = (serverUrl: string): void => {
  const search = searchWithServerUrl(window.location.search, serverUrl)
  window.history.replaceState(null, '', `${window.location.pathname}${search}`)
}

/**
 * Root index:
 *
 * - **unauthed**: renders the landing page (the launcher's introduction beside
 *   the server picker), which signs in by SMART standalone launch, or with the
 *   EHR launch the page was opened with — see `../sign-in.ts` for the flow.
 * - **authed**: redirects to `/home`, whose gate sends a plain SMART server's
 *   session on to `/fhir-home`.
 */
const Route = createFileRoute('/')({
  component: LandingRoute,
})

/**
 * Reads the router context the landing page needs and hands it down, so
 * {@link Landing} itself takes plain props and mounts in a test under a bare
 * router — the arrangement `settings/index.tsx` uses.
 */
function LandingRoute(): JSX.Element {
  const bootProblem = Route.useRouteContext({
    select: (context: RouterContext) => context.signInProblem,
  })
  const ehrLaunch = Route.useRouteContext({
    select: (context: RouterContext) => context.ehrLaunch,
  })
  return <Landing bootSignInProblem={bootProblem} ehrLaunch={ehrLaunch} />
}

/** How the landing page starts a sign-in and leaves for it — injected by tests. */
interface LandingSignIn {
  /**
   * Begin a SMART sign-in against `target`, yielding the authorization URL: an
   * EHR launch when `launch` is given, a standalone launch otherwise. A server
   * inside the page has no sign-in: it yields this page's own URL, naming that
   * server.
   */
  readonly start: (target: string, launch: string | undefined) => Promise<SignInStep<string>>
  /** Leave for the URL `start` yielded. */
  readonly leave: (url: string) => void
}

/**
 * The real {@link LandingSignIn}. Sign-in only starts from this landing, which
 * sits at the app root, so the page's own directory is the served base — the
 * same value `main-web` hands the router and the callback re-derives (see
 * `sign-in.ts`). The gate's `?returnTo=` rides the retained sign-in request, because the
 * registered redirect URI drops it. Request access's `?prompt=consent` rides
 * the authorization request, to show the server's limited page again.
 */
const browserSignIn: LandingSignIn = {
  start: (target, launch) =>
    startSignIn(target, window, basenameOf(window.location.pathname), {
      returnTo: returnToOnPage(window.location.href),
      launch,
      prompt: promptOnPage(window.location.href),
    }),
  leave: (url) => {
    window.location.assign(url)
  },
}

/** The menu's servers: those inside the page, then those on the network. */
const PRESET_GROUPS = [...IN_PROCESS_SERVER_PRESET_GROUPS, ...serverPresetGroupsFor('wildflower')]

/**
 * Whether the landing should start signing in as soon as it opens, rather than
 * wait for a click: the page already has a usable server (named by the URL, as
 * in a server's own link into the app, the auth gate's bounce or a SMART
 * launch's `iss`, which `main-web`'s boot turns into `?server=`, or remembered
 * from this tab's last sign-in, as after a reload or an expiry), that server is
 * reachable from this page, and no sign-in has just failed — retrying one on
 * arrival would loop the reader through the authorization server.
 * `ConnectProvider` still waits when the reader came Back to this page.
 */
const shouldSignInOnArrival = (arrival: {
  readonly hasChosenServer: boolean
  readonly blockedReason: string | undefined
  readonly bootSignInProblem: string | undefined
}): boolean =>
  arrival.hasChosenServer &&
  arrival.blockedReason === undefined &&
  arrival.bootSignInProblem === undefined

/**
 * The web entry's landing page, in the shared Wildflower chrome: the
 * launcher's `APP_DESCRIPTIONS` introduction beside the `ConnectMenu`, where picking
 * a server signs in to it. Opened already naming a server, it signs in straight
 * away (see {@link shouldSignInOnArrival}). `main-web`'s boot points the page at
 * the server a SMART launch's `iss` names, so a launch signs in on arrival the
 * same way, carrying `ehrLaunch`.
 *
 * @param bootSignInProblem - Why a sign-in failed on the *previous* page load,
 *   before this tree existed, and the server it was to. `main-web` redeems the
 *   authorization code ahead of mounting the router, so that failure has to be
 *   carried in rather than raised here. The menu shows it until a fresh
 *   attempt starts.
 * @param ehrLaunch - The SMART EHR launch the page load was opened with, until
 *   a sign-in takes it. The first sign-in to its server takes it, and no other
 *   carries it: the authorization server spends a launch on the authorization request, so a
 *   second attempt (a retry, a landing mounted again, or Back from the
 *   authorization server) signs in without it rather than offering a spent
 *   one. `main-web` makes it once per page load, so mounting the landing again
 *   does not bring it back.
 * @param signIn - How to start a sign-in and leave for it; the browser's own by
 *   default.
 *
 * @remarks
 * The page keeps only the policy: which server it is pointed at, whether to
 * sign in to it on arrival, what failed before it loaded, and what signing in
 * means (`connect`). `ConnectProvider` runs every sign-in, and draws this page
 * only when there is something on it for the reader to do.
 */
function Landing({
  bootSignInProblem,
  ehrLaunch,
  signIn = browserSignIn,
}: {
  readonly bootSignInProblem?: SignInProblem
  readonly ehrLaunch?: UnsentEhrLaunch
  readonly signIn?: LandingSignIn
}): JSX.Element {
  const navigate = useNavigate()
  const authSignal = useSubscribable(useAuthStateSubscribable())

  // Bounce an already-signed-in reader on to the app. In an effect, not in the
  // render body: `navigate` schedules a router state update, and calling it
  // while rendering updates a component mid-render (React warns, and under
  // StrictMode the render runs twice), so the navigation could be dropped and
  // leave the landing page sitting there authed.
  const authed = isAuthed(authSignal)
  useEffect(() => {
    if (authed) void navigate({ to: '/home' })
  }, [authed, navigate])

  if (authed) return <></>

  // The server this page is pointed at, if any: the one `?server=` names, else
  // the one this tab was last using. A sign-in to it makes it the session's
  // server, which every request then goes to.
  const serverUrl = chosenServerUrl(window.location.search, window.sessionStorage)
  const pageIsSecure = window.location.protocol === 'https:'

  /**
   * `problem`'s reason, followed by the Local Network Access hint when the
   * server the failed sign-in was to is a loopback one and this page is
   * secure.
   */
  const arrivalProblemFor = (problem: SignInProblem): string =>
    problem.serverUrl === undefined
      ? problem.reason
      : withLocalNetworkAccessHint(problem.reason, problem.serverUrl, { pageIsSecure })

  // Keyed on a server the page can actually use, not on a `?server=`'s bare
  // presence: a junk value names no server, and the reader picks one. The
  // reason it is blocked is said up front, while the reader is still looking at
  // the address they entered, rather than later as a discovery failure: an
  // https page cannot reach a plaintext server unless it is loopback.
  const chosenServer =
    serverUrl === undefined
      ? undefined
      : { url: serverUrl, blockedReason: insecureTargetReason(serverUrl, { pageIsSecure }) }

  /**
   * How the page signs in, for a pick and for the chosen server alike: point the
   * page at the server and leave for the authorization endpoint discovered at
   * its FHIR base (a Wildflower server's origin, or a plain SMART server's
   * base) — the SMART standalone launch, the same flow the
   * server-docs console runs. Resolves to the problem to show if it could not
   * start, or `undefined` once the page is leaving. The reader comes back to
   * the app root with a code, which `main-web`'s boot redeems before the router
   * mounts, then settles on the gate's `returnTo` (`/home` by default). Nothing
   * is held here across the redirect but the retained sign-in request in
   * `sessionStorage`, which carries no credential.
   *
   * The problem goes back bare: the provider adds the Local Network Access hint
   * when it applies, and has already refused a plain-http server this https
   * page could not reach.
   *
   * The first sign-in to the `ehrLaunch` server carries its launch (the sign-in
   * on arrival, unless the server was blocked), making it an EHR launch.
   *
   * The server's host is redacted from telemetry first, so a discovery or
   * sign-in failure that names it reports `{host}`.
   */
  const connect = (targetUrl: string): Promise<string | undefined> => {
    redactServerHost(targetUrl)
    rememberServer(targetUrl)
    return signIn.start(targetUrl, ehrLaunch?.takeFor(targetUrl)).then((started) => {
      if (started.tag === 'Failed') return started.reason
      signIn.leave(started.value)
      return undefined
    })
  }

  return (
    <AppLandingPage app="launcher">
      <ConnectMenu
        target="wildflower"
        presetGroups={PRESET_GROUPS}
        connect={connect}
        // The boot failure was about the server that sign-in was to, which
        // `main-web`'s boot points `?server=` back at, so it is the chosen
        // server below and its Local Network Access hint is for that
        // server; the menu adds the hint to the problems of the sign-ins it
        // runs itself.
        arrivalProblem={
          bootSignInProblem === undefined ? undefined : arrivalProblemFor(bootSignInProblem)
        }
        // Only when one is chosen: the sign-in on arrival is for it, and
        // this is the way back in when that couldn't run or failed.
        // Picking a server signs in on its own, so this would be a dead
        // second step otherwise.
        chosenServer={chosenServer}
        // Read once, when the menu mounts: a pick's `?server=` must not
        // make this page look newly arrived and start a second sign-in.
        autoConnect={shouldSignInOnArrival({
          hasChosenServer: chosenServer !== undefined,
          blockedReason: chosenServer?.blockedReason,
          bootSignInProblem: bootSignInProblem?.reason,
        })
          ? chosenServer?.url
          : undefined
      }
    >
      <AppLandingPage app="launcher">
        <ConnectMenu
          target="wildflower"
          // The boot failure was about the server that sign-in was to, which
          // `main-web`'s boot points `?server=` back at, so it is the chosen
          // server below and its Local Network Access hint is for that
          // server; the provider adds the hint to the problems of the sign-ins
          // it runs itself.
          arrivalProblem={
            bootSignInProblem === undefined ? undefined : arrivalProblemFor(bootSignInProblem)
          }
          // Only when one is chosen: this is the way back in when the sign-in
          // on arrival couldn't run or failed. Picking a server signs in on
          // its own, so this would be a dead second step otherwise.
          chosenServer={chosenServer}
        />
      </AppLandingPage>
    </ConnectProvider>
  )
}

export { Landing, Route, shouldSignInOnArrival }
export type { LandingSignIn }
