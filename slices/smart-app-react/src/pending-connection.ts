import {
  completeSignInAfterRedirectHere,
  type ConnectionFailure,
  type SignInLanding,
  type SmartConnection,
  type SmartRuntime,
  smartRuntimeFor,
  smartSignInLayer,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { unknownErrorToString } from '@wildflowerhealthio/kitchen-sink'
import { useContextOrThrow } from '@wildflowerhealthio/react-kitchen-sink'
import { Effect, Option } from 'effect'
import { createContext } from 'react'

import { EMPTY_SERVER, type InProcessServer, inProcessServerAt } from './in-process-servers.ts'

/**
 * The connection the app root has under way, which `SmartHandshakeGate`
 * completes and renders the app over: the sign-in that came back to the page
 * ({@link pendingSignIn}).
 */
interface PendingConnection {
  /** Completes the connection into the runtime the app runs over. The gate runs it once. */
  readonly completing: Effect.Effect<SmartRuntime, ConnectionFailure>
  /** The app root, where a connection that fails goes, as `?launchError`. */
  readonly appRootRedirectUri: string
  /** Called once with the server the app is connected to. */
  readonly onConnected: (connection: SmartConnection) => void
}

/**
 * Builds the runtime of the app's in-browser demo: `SmartAppRoot`'s
 * `openDemo`. Its server is inside the page, at `IN_PROCESS_BASE_URL`.
 */
type OpenDemo = () => Promise<SmartRuntime>

/** Builds the runtime of a new empty server, whose code loads only now. */
const openEmptyServer = async (): Promise<SmartRuntime> => {
  const { emptyServerSmartRuntime } =
    await import('@wildflowerhealthio/fhir-r4-react/smart/in-process')
  return Effect.runPromise(emptyServerSmartRuntime)
}

/**
 * The runtime `open` builds for `server`. The page says which server it is on
 * by the address the runtime is connected to, so one at any other address fails.
 */
const openingInProcessServer = (
  { fhirBaseUrl, copy }: InProcessServer,
  open: () => Promise<SmartRuntime>
): Effect.Effect<SmartRuntime, ConnectionFailure> =>
  Effect.tryPromise({
    try: open,
    catch: (cause): ConnectionFailure => ({
      reason: `${copy.didNotOpen}: ${unknownErrorToString(cause)}`,
    }),
  }).pipe(
    Effect.filterOrFail(
      (runtime) => runtime.connection.fhirBaseUrl === fhirBaseUrl,
      (): ConnectionFailure => ({
        reason: `${copy.didNotOpen}: its server is not the one at ${fhirBaseUrl}.`,
      })
    )
  )

/**
 * The runtime that reaches the server `connection` names: over the network,
 * unless it is a server inside the page. Those are opened here, the first time
 * anything of them loads.
 */
const runtimeReaching = (
  connection: SmartConnection,
  openDemo: OpenDemo
): Effect.Effect<SmartRuntime, ConnectionFailure> =>
  inProcessServerAt(connection.fhirBaseUrl).pipe(
    Option.map((server) =>
      openingInProcessServer(server, server === EMPTY_SERVER ? openEmptyServer : openDemo)
    ),
    Option.getOrElse(() => Effect.succeed(smartRuntimeFor(connection)))
  )

/**
 * The sign-in the page landed on, completing into the runtime that reaches
 * the server it signed in to: the code is redeemed (or the self-addressed
 * return accepted) as `landing` says, then {@link runtimeReaching}.
 */
const pendingSignIn = (
  landing: SignInLanding,
  {
    openDemo,
    onConnected,
  }: Pick<PendingConnection, 'onConnected'> & {
    readonly openDemo: OpenDemo
  }
): PendingConnection => ({
  appRootRedirectUri: landing.appRootRedirectUri,
  onConnected,
  completing: completeSignInAfterRedirectHere(landing).pipe(
    Effect.provide(smartSignInLayer(window)),
    Effect.flatMap((connection) => runtimeReaching(connection, openDemo))
  ),
})

/** The {@link PendingConnection} `SmartAppRoot` provides for `SmartHandshakeGate`. */
const PendingConnectionContext = createContext<PendingConnection | null>(null)
PendingConnectionContext.displayName = 'PendingConnectionContext'

/** The {@link PendingConnection} `SmartAppRoot` provides; throws outside it. */
const usePendingConnection = (): PendingConnection => useContextOrThrow(PendingConnectionContext)

export {
  pendingSignIn,
  PendingConnectionContext,
  usePendingConnection,
  type OpenDemo,
  type PendingConnection,
}
