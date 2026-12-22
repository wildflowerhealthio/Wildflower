import { QueryClientProvider } from '@tanstack/react-query'
import {
  APP_DESCRIPTIONS,
  TELEMETRY_CONSENT_COPY,
  type AppSectionId,
} from '@wildflowerhealthio/branding-core'
import { AppLandingPage, BrandBar } from '@wildflowerhealthio/branding-react'
import {
  CrashReportingBoundary,
  TelemetryConsentGate,
  TelemetryStatusControl,
  useConsentedTelemetryStart,
  useTelemetryConsentControls,
} from '@wildflowerhealthio/telemetry-react'
import {
  redactServerHost,
  Sentry,
  setFhirServerHost,
  setLaunchTag,
} from '@wildflowerhealthio/telemetry-web'
import { type Data, Effect, Match, Option } from 'effect'
import { useCallback, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react'

import {
  appRootRedirectUri,
  buildSmartQueryClient,
  discardRefusedSignInAfterRedirectHere,
  isSmartHandshakeQuery,
  launchError,
  type RootArrival,
  rootArrivalFrom,
  smartSignInLayer,
  type SmartConnection,
  type SmartRegistration,
  type SmartRuntime,
} from '@wildflowerhealthio/fhir-r4-react/smart'

import { ConnectMenu } from './connect-menu.tsx'
import { DemoLine } from './demo-line.tsx'
import { LaunchPage } from './launch-page.tsx'
import {
  pendingDemo,
  pendingSignIn,
  type PendingConnection,
  PendingConnectionContext,
} from './pending-connection.ts'
import { redirectForLaunchRequest } from './redirect-for-launch-request.ts'
import { clearReturnRoute } from './return-route.ts'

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

/** The `launch` tag telemetry carries for each {@link RootArrival}, until a demo is opened. */
const LAUNCH_TAGS = {
  LaunchRequest: 'launching',
  SignInReturn: 'launched',
  SelfAddressedSignInReturn: 'launched',
  SignInRefused: 'standalone',
  Visit: 'standalone',
} as const satisfies Record<RootArrival['_tag'], string>

/**
 * The launch failure `arrival` reports, for the connect menu's banner: the
 * authorization server's refusal, or our own `?launchError` a failed launch
 * came back with.
 */
const launchFailureOf = (arrival: RootArrival): Option.Option<Error> =>
  Match.value(arrival).pipe(
    Match.tag('SignInRefused', ({ refusal }) => Option.some(launchError(Option.some(refusal)))),
    Match.tag('Visit', ({ launchError: failure }) =>
      Option.map(failure, (body) => launchError(Option.some(body)))
    ),
    Match.orElse(() => Option.none())
  )

/** Props for {@link SmartAppRoot}. */
interface SmartAppRootProps {
  /**
   * Which app this is: picks the `AppLanding` introduction on the standalone
   * page, and names the app on the launch page.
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
   * (`fhir-r4-react/smart/in-process`'s `inProcessSmartRuntime`). The connect
   * menu offers the demo only when this is given. It is first called once the
   * reader opens the demo, so import the server and the seed inside it
   * (`await import(…)`), and nothing of a demo loads before then.
   */
  readonly openDemo?: () => Promise<SmartRuntime>
  /** The app itself, rendered under `BrandBar` once signed in, or in the demo. */
  readonly children: ReactNode
}

/**
 * The telemetry status control, reading the answer out of the surrounding
 * `TelemetryConsentGate` and reopening its dialog when pressed.
 */
function ConsentStatusControl(): JSX.Element {
  const { consent, reopen } = useTelemetryConsentControls()
  return <TelemetryStatusControl consent={consent} copy={TELEMETRY_CONSENT_COPY} onPress={reopen} />
}

/**
 * The launch page, and the sign-in for the launch the page arrived with,
 * once: mounted only under the consent gate, so the sign-in starts once the
 * visitor has answered. The ref holds under StrictMode's second effect run,
 * and the launch works only once. A launch that fails before it leaves
 * replaces the page with the app root carrying `?launchError`.
 *
 * A page restored from the back-forward cache after leaving for the
 * authorization server holds a launch that is already spent, so it replaces
 * itself with the bare app root: a plain visit, with the connect menu.
 */
function LaunchingApp({
  app,
  registration,
  launchRequest,
  basepath,
  replaceLocation,
}: Pick<SmartAppRootProps, 'app' | 'registration' | 'basepath'> & {
  readonly launchRequest: Data.TaggedEnum.Value<RootArrival, 'LaunchRequest'>
  readonly replaceLocation: (url: string) => void
}): JSX.Element {
  const launchAuthorized = useRef(false)
  useEffect(() => {
    if (launchAuthorized.current) return
    launchAuthorized.current = true
    void redirectForLaunchRequest(registration, launchRequest, window.location.href, basepath).then(
      Option.map(replaceLocation)
    )
  }, [registration, launchRequest, basepath, replaceLocation])

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent): void => {
      if (event.persisted) {
        replaceLocation(appRootRedirectUri(window.location.href, basepath))
      }
    }
    window.addEventListener('pageshow', onPageShow)
    return (): void => {
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [basepath, replaceLocation])

  return <LaunchPage message={`Launching ${APP_DESCRIPTIONS[app].name}…`} />
}

/**
 * The app with a connection under way: `BrandBar`, with the telemetry status
 * control at its end, then `belowBrandBar`, over `children` in an error boundary
 * that reports what it catches, under the {@link PendingConnection} their
 * `SmartHandshakeGate` completes.
 */
function LaunchedApp({
  pendingConnection,
  belowBrandBar,
  telemetry,
  children,
}: Pick<SmartAppRootProps, 'telemetry' | 'children'> & {
  readonly pendingConnection: PendingConnection
  /** A line that stays under the brand bar: what tells a demo from a sign-in. */
  readonly belowBrandBar?: ReactNode
}): JSX.Element {
  return (
    <PendingConnectionContext value={pendingConnection}>
      <BrandBar trailing={<ConsentStatusControl />} />
      {belowBrandBar}
      <CrashReportingBoundary extraContext={{ app: telemetry.app }}>
        {children}
      </CrashReportingBoundary>
    </PendingConnectionContext>
  )
}

/**
 * The standalone page, `branding-react`'s `AppLandingPage`: the app's
 * introduction beside the `ConnectMenu`, in an error boundary that reports
 * what it catches, showing `launchFailure` as its `arrivalProblem`, and the
 * telemetry status control above the footer.
 */
function ConnectMenuPage({
  app,
  registration,
  telemetry,
  redirectUri,
  launchFailure,
  startDemo,
}: Pick<SmartAppRootProps, 'app' | 'registration' | 'telemetry'> & {
  /** The app root, which the connect menu's sign-in comes back to. */
  readonly redirectUri: string
  /** The launch failure the page arrived with, if it arrived with one. */
  readonly launchFailure: Option.Option<Error>
  /** Replace this page with the app's demo, for an app that has one. */
  readonly startDemo: (() => void) | undefined
}): JSX.Element {
  return (
    <AppLandingPage app={app} aboveFooter={<ConsentStatusControl />}>
      <CrashReportingBoundary extraContext={{ app: telemetry.app }} headingLevel={2}>
        <ConnectMenu
          target="fhir-r4"
          clientId={registration.clientId}
          scope={registration.scope}
          redirectUri={redirectUri}
          arrivalProblem={Option.getOrUndefined(launchFailure)}
          startDemo={startDemo}
        />
      </CrashReportingBoundary>
    </AppLandingPage>
  )
}

/**
 * Tag Sentry's events with the host of the FHIR server `connection` names. A
 * server URL that does not parse is reported, and tagged as having no host.
 * The report leaves the URL out, and the URL is redacted as written: it can
 * name the server in a shape no URL scrubbing recognizes, such as a bare
 * hostname.
 */
const tagFhirServerHost = (connection: SmartConnection): void => {
  const fhirServerUrl = URL.parse(connection.fhirBaseUrl)
  if (fhirServerUrl === null) {
    redactServerHost(connection.fhirBaseUrl)
    Sentry.captureException(new Error("The SMART handshake's FHIR server is not a URL"), {
      tags: { source: 'fhir-server-host' },
    })
  }
  setFhirServerHost(fhirServerUrl === null ? null : fhirServerUrl.host)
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
 *   that failed and landed back here. Once the reader opens the app's demo
 *   (`openDemo`), {@link LaunchedApp} takes its place at the app root, under a
 *   {@link DemoLine}, and the same gate completes the demo as it does a
 *   sign-in. Leaving the demo loads the app root afresh.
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

  const [demoStarted, setDemoStarted] = useState(false)
  // The menu can be open at any of the app's routes, or at a failed launch's
  // `?launchError`; the demo starts at the app root, before a router reads the URL.
  const startDemo = (): void => {
    window.history.replaceState(window.history.state, '', redirectUri)
    setDemoStarted(true)
  }
  const leaveDemo = (): void => {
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
              onConnected
            )
          )
        ),
        Match.tag('SignInRefused', 'Visit', () =>
          Option.fromNullable(openDemo).pipe(
            Option.filter(() => demoStarted),
            Option.map((open) =>
              pendingDemo(open, { appRootRedirectUri: redirectUri, onConnected })
            )
          )
        ),
        Match.tag('LaunchRequest', () => Option.none()),
        Match.exhaustive
      ),
    [arrival, registration, redirectUri, onConnected, openDemo, demoStarted]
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
      launch: demoStarted ? 'demo' : LAUNCH_TAGS[arrival._tag],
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

  // The demo opens on the page the menu was on, whose events are `standalone`.
  useEffect(() => {
    if (telemetryStarted && demoStarted) setLaunchTag('demo')
  }, [telemetryStarted, demoStarted])

  return (
    <TelemetryConsentGate copy={TELEMETRY_CONSENT_COPY} onDecided={startTelemetry}>
      {Match.value(arrival).pipe(
        Match.tag('LaunchRequest', (launchRequest) => (
          <CrashReportingBoundary extraContext={{ app: telemetry.app }}>
            <LaunchingApp
              app={app}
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
                  belowBrandBar={demoStarted ? <DemoLine leaveDemo={leaveDemo} /> : null}
                  telemetry={telemetry}
                >
                  {children}
                </LaunchedApp>
              )),
              Option.getOrElse(() => (
                <ConnectMenuPage
                  app={app}
                  registration={registration}
                  telemetry={telemetry}
                  redirectUri={redirectUri}
                  launchFailure={launchFailure}
                  startDemo={openDemo === undefined ? undefined : startDemo}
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
