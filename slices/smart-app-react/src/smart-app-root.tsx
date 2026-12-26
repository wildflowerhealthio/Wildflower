import { QueryClientProvider } from '@tanstack/react-query'
import { TELEMETRY_CONSENT_COPY, type AppSectionId } from '@wildflowerhealthio/branding-core'
import {
  CrashReportingBoundary,
  TelemetryConsentGate,
  useConsentedTelemetryStart,
} from '@wildflowerhealthio/telemetry-react'
import { Sentry, setLaunchTag } from '@wildflowerhealthio/telemetry-web'
import { Effect, Match, Option } from 'effect'
import { useCallback, useEffect, useMemo, useState, type JSX, type ReactNode } from 'react'

import {
  appRootRedirectUri,
  buildSmartQueryClient,
  discardRefusedSignInAfterRedirectHere,
  isSmartHandshakeQuery,
  launchError,
  refusalToShow,
  type RootArrival,
  rootArrivalFrom,
  smartSignInLayer,
  type SmartConnection,
  type SmartRegistration,
} from '@wildflowerhealthio/fhir-r4-react/smart'

import { ConnectMenuPage } from './connect-menu-page.tsx'
import { InProcessServerLine } from './in-process-server-line.tsx'
import { inProcessServerAt } from './in-process-servers.ts'
import { LaunchedApp } from './launched-app.tsx'
import { LaunchingApp } from './launching-app.tsx'
import { type OpenDemo, type PendingConnection, pendingSignIn } from './pending-connection.ts'
import { clearReturnRoute } from './return-route.ts'
import { tagFhirServerHost } from './tag-fhir-server-host.ts'

/**
 * Where a SMART app's telemetry goes, once the visitor consents to it: the
 * app's own Sentry project and the name its events carry.
 */
interface SmartAppTelemetry {
  /**
   * The DSN of the app's Sentry project, from the app's own
   * `VITE_SENTRY_DSN_<APP>` build variable. Empty when the build names none,
   * and then nothing is reported whatever the visitor answers.
   */
  readonly dsn: string
  /**
   * The app's id, e.g. `'medications-web'`: the `app` tag on every event and
   * the OpenTelemetry service name.
   */
  readonly app: string
}

/** The `launch` tag telemetry carries for each {@link RootArrival}, until the app turns out to be on a server inside the page. */
const LAUNCH_TAGS = {
  LaunchRequest: 'launching',
  SignInReturn: 'launched',
  SelfAddressedSignInReturn: 'launched',
  SignInRefused: 'standalone',
  Visit: 'standalone',
} as const satisfies Record<RootArrival['_tag'], string>

/**
 * The launch failure `arrival` reports, for the connect menu's banner: the
 * authorization server's refusal (as far as `refusalToShow` lets it be shown,
 * which reads the retained sign-in request, so this runs before an effect drops
 * it), or our own `?launchError` a failed launch came back with.
 */
const launchFailureOf = (arrival: RootArrival): Option.Option<Error> =>
  Match.value(arrival).pipe(
    Match.tag('SignInRefused', (refused) =>
      refusalToShow(refused).pipe(
        Effect.map((body) => Option.some(launchError(Option.some(body)))),
        Effect.provide(smartSignInLayer(window)),
        Effect.runSync
      )
    ),
    Match.tag('Visit', ({ launchError: failure }) =>
      Option.map(failure, (body) => launchError(Option.some(body)))
    ),
    Match.orElse(() => Option.none())
  )

/** Props for {@link SmartAppRoot}. */
interface SmartAppRootProps {
  /**
   * Which app this is: picks the `AppLanding` introduction on the standalone
   * page.
   */
  readonly app: AppSectionId
  /**
   * The app's SMART registration: what a launch the page arrives with, the
   * standalone `ConnectMenu` and the sign-in's return all sign in as. The
   * redirect URI is this page's root and the FHIR server is the launch's `iss`
   * or the user's pick, so neither is part of it.
   */
  readonly registration: SmartRegistration
  /** Where the app's telemetry goes once the visitor consents to it. */
  readonly telemetry: SmartAppTelemetry
  /**
   * The directory the app is served from, slash-suffixed: a routed app's
   * `SmartAppPage.basepath`. The OAuth redirect URI is this directory on the
   * page's origin (`appRootRedirectUri`), whichever of the app's routes the
   * page was opened at. Omitted, it is the page URL's own directory, right
   * for an app that is only ever opened at its root.
   */
  readonly basepath?: string
  /**
   * The query string the page arrived with, read once, on mount, into its
   * `RootArrival` (`rootArrivalFrom`). Defaults to `window.location.search`;
   * tests pass one, e.g. `'?code=c&state=s'`. A later change to the prop is
   * ignored — see the remarks on {@link SmartAppRoot}.
   */
  readonly search?: string
  /**
   * Replaces the page with `url` in the session history, as the launch page
   * leaves for the app root. Defaults to `window.location.replace`; tests pass
   * a spy, since jsdom's `location` cannot be spied on.
   */
  readonly replaceLocation?: (url: string) => void
  /**
   * Build the runtime of the app's in-browser demo: a FHIR server in the page,
   * holding what the app chose to seed it with
   * (`fhir-r4-react/smart/in-process`'s `inProcessSmartRuntime`), at
   * `IN_PROCESS_BASE_URL`. It is first called once a sign-in to that server
   * comes back, so import the server and the seed inside it
   * (`await import(…)`), and nothing of a demo loads before then.
   */
  readonly openDemo: OpenDemo
  /** The app itself, rendered under `BrandBar` once connected. */
  readonly children: ReactNode
}

/** Replaces the page with `url` in the session history. */
const replaceWindowLocation = (url: string): void => {
  window.location.replace(url)
}

/**
 * The top-level root every first-party SMART app mounts: the telemetry consent
 * gate, then, by the page's `RootArrival`, the launch page, or one
 * `QueryClientProvider` around the app or the connect menu in shared
 * Wildflower chrome.
 *
 * - **LaunchRequest** (the URL carries `iss`, with or without an EHR's
 *   `launch`): {@link LaunchPage} while the root signs in for the launch with
 *   `registration`, once, in an error boundary that reports what it catches. A
 *   launch that fails before it leaves comes back to this root as
 *   `?launchError`.
 * - **SignInReturn** or **SelfAddressedSignInReturn** (a sign-in came back):
 *   {@link LaunchedApp}, whose `SmartHandshakeGate` completes the sign-in as a
 *   query on the shared client.
 * - **SignInRefused** or **Visit** (the authorization server's refusal, or a
 *   bare visit): {@link ConnectMenuPage}, showing the refusal, or a launch
 *   that failed and landed back here.
 *
 * The app's in-browser demo (`openDemo`) and the empty server are none of
 * their own: each is a sign-in to a server inside the page
 * (`IN_PROCESS_BASE_URL`, `EMPTY_IN_PROCESS_BASE_URL`), which the menu offers
 * as a server to pick and a `?iss=` can name. It comes back as any open
 * server's does, and the runtime that reaches the server is opened in the page.
 * {@link InProcessServerLine} shows above the app once it is connected to one,
 * and leaving loads the app root afresh.
 *
 * @remarks
 * **Nothing starts before the visitor answers the consent dialog.** Every
 * branch renders inside `TelemetryConsentGate`, so until an answer is stored
 * the page is the dialog alone: no launch is authorized, neither the connect
 * menu nor the app mounts, and no query runs. A stored answer skips the
 * dialog, so a returning visitor's launch starts at once. A launch waits for
 * a first visitor's answer: the authorization server refuses one older than 5 minutes, and
 * that failure comes back here as `?launchError` and lands on the connect
 * menu. A ref guards the authorize, so StrictMode's second effect run cannot
 * spend the launch twice. A page restored from the back-forward cache after
 * leaving for the authorization server does not re-run the authorize: it
 * replaces itself with the bare app root, a plain visit. The answer goes to
 * `telemetry-react`'s `useConsentedTelemetryStart` with `telemetry`'s DSN and
 * the tags `app` and `launch` (`launching`, `launched` or `standalone`), and
 * the SDK starts only if a switch is on. Once it runs, the root tags events
 * with the FHIR server's host once the gate tells it the app is connected
 * (`onConnected`), reports every failed read on its client, and reports the
 * launch failure the page arrived with (a failed handshake among them), once.
 *
 * The arrival is parsed once, on mount: every sign-in arrival has its retained
 * sign-in requests taken and `code`/`state`/`error` scrubbed from the URL
 * (`completeSignInAfterRedirectHere` on a return,
 * `discardRefusedSignInAfterRedirectHere` on a refusal), so re-reading the URL
 * later would flip a sign-in back to the connect menu. See the guardrails in
 * `slices/smart-app-react/AGENTS.md`.
 */
function SmartAppRoot({
  app,
  registration,
  telemetry,
  basepath,
  search,
  replaceLocation = replaceWindowLocation,
  openDemo,
  children,
}: SmartAppRootProps): JSX.Element {
  const [arrival] = useState(() => rootArrivalFrom(search ?? window.location.search))
  // The app root is also the OAuth redirect target, the same URI whichever of
  // the app's routes the page opened at. Derived on mount, not at module
  // load, so importing this module never reads `window`.
  const [redirectUri] = useState(() => appRootRedirectUri(window.location.href, basepath))
  const [connection, setConnection] = useState<Option.Option<SmartConnection>>(Option.none())
  const onConnected = useCallback((connected: SmartConnection) => {
    setConnection(Option.some(connected))
  }, [])

  const connectedInProcessServer = Option.flatMap(connection, ({ fhirBaseUrl }) =>
    inProcessServerAt(fhirBaseUrl)
  )
  const isInsidePage = Option.isSome(connectedInProcessServer)
  const leaveServer = (): void => {
    replaceLocation(redirectUri)
  }

  // Memoised, so the gate's effects keyed on its pending connection run once.
  const pendingConnection = useMemo(
    (): Option.Option<PendingConnection> =>
      Match.value(arrival).pipe(
        Match.tag('SignInReturn', 'SelfAddressedSignInReturn', (signInArrival) =>
          Option.some(
            pendingSignIn(
              { arrival: signInArrival, registration, appRootRedirectUri: redirectUri },
              { openDemo, onConnected }
            )
          )
        ),
        Match.orElse(() => Option.none())
      ),
    [arrival, registration, redirectUri, onConnected, openDemo]
  )

  // A plain visit (a fresh one, a failed launch sent back here, a page back
  // from the back-forward cache) or a refused sign-in completes no launch, so
  // the route a launch saved to return to is cleared: it must not hijack a
  // later callback. A refused sign-in also takes the connection in progress,
  // as every callback arrival does; the menu shows the refusal, and a storage
  // that will not give the records up is reported.
  useEffect(() => {
    Match.value(arrival).pipe(
      Match.tag('SignInRefused', (refused) => {
        clearReturnRoute(window.sessionStorage)
        discardRefusedSignInAfterRedirectHere(refused).pipe(
          Effect.provide(smartSignInLayer(window)),
          Effect.tapError((discardError) =>
            Effect.sync(() => {
              Sentry.captureException(discardError, { tags: { source: 'pending-connection' } })
            })
          ),
          Effect.runFork
        )
      }),
      Match.tag('Visit', () => {
        clearReturnRoute(window.sessionStorage)
      }),
      Match.orElse(() => undefined)
    )
  }, [arrival])

  // A failed launch lands back here carrying its reason — our own `?launchError`
  // from the launch page or the token exchange, or the authorization server's
  // own OAuth `?error` — read with the arrival, so it does not vanish when a
  // completion rewrites the URL. The menu drops it once the reader starts
  // another connect.
  const [launchFailure] = useState(() => launchFailureOf(arrival))

  // One QueryClient for the whole page: the app completes the SMART handshake
  // as a query on it and runs its own reads on it too, so they share one cache
  // and the single-use code is exchanged exactly once even under StrictMode's
  // double-mount. Every failed read is reported; `captureException` does
  // nothing while Sentry has not been initialized, which it never is without a
  // yes, so the report needs no consent check of its own. A failed handshake
  // is not reported here: the app sends it back to this root as `?launchError`,
  // and it is reported there, once, as the launch failure the page arrived with.
  const [queryClient] = useState(() =>
    buildSmartQueryClient({
      onQueryError: (queryError, failedQuery) => {
        if (isSmartHandshakeQuery(failedQuery)) return
        Sentry.captureException(queryError, { tags: { source: 'query' } })
      },
    })
  )

  // The launch failure the page arrived with is reported once, as soon as an
  // answer starts Sentry.
  const { telemetryStarted, startTelemetry } = useConsentedTelemetryStart({
    dsn: telemetry.dsn,
    tags: {
      app: telemetry.app,
      launch: LAUNCH_TAGS[arrival._tag],
    },
    onFirstStart: () => {
      Option.map(launchFailure, (failure) =>
        Sentry.captureException(failure, { tags: { source: 'launch-error' } })
      )
    },
  })

  // Once Sentry runs and the app is connected, tag its events with the FHIR
  // server it is connected to.
  useEffect(() => {
    if (telemetryStarted) Option.map(connection, tagFhirServerHost)
  }, [telemetryStarted, connection])

  // A server inside the page comes back as a sign-in does, `launched`, and is
  // known for one once it is connected. Either is tagged `demo`, which tells
  // its reports from those of an app on a server that somebody runs.
  useEffect(() => {
    if (telemetryStarted && isInsidePage) setLaunchTag('demo')
  }, [telemetryStarted, isInsidePage])

  return (
    <TelemetryConsentGate copy={TELEMETRY_CONSENT_COPY} onDecided={startTelemetry}>
      {Match.value(arrival).pipe(
        Match.tag('LaunchRequest', (launchRequest) => (
          <CrashReportingBoundary extraContext={{ app: telemetry.app }}>
            <LaunchingApp
              registration={registration}
              launchRequest={launchRequest}
              basepath={basepath}
              replaceLocation={replaceLocation}
            />
          </CrashReportingBoundary>
        )),
        Match.tag('SignInReturn', 'SelfAddressedSignInReturn', 'SignInRefused', 'Visit', () => (
          <QueryClientProvider client={queryClient}>
            {pendingConnection.pipe(
              Option.map((pending) => (
                <LaunchedApp
                  key="launched"
                  pendingConnection={pending}
                  belowBrandBar={connectedInProcessServer.pipe(
                    Option.map((server) => (
                      <InProcessServerLine
                        key="in-process-server-line"
                        server={server}
                        leaveServer={leaveServer}
                      />
                    )),
                    Option.getOrNull
                  )}
                  telemetryApp={telemetry.app}
                >
                  {children}
                </LaunchedApp>
              )),
              Option.getOrElse(() => (
                <ConnectMenuPage
                  app={app}
                  registration={registration}
                  telemetryApp={telemetry.app}
                  redirectUri={redirectUri}
                  launchFailure={launchFailure}
                />
              ))
            )}
          </QueryClientProvider>
        )),
        Match.exhaustive
      )}
    </TelemetryConsentGate>
  )
}

export { SmartAppRoot, type SmartAppRootProps, type SmartAppTelemetry }
