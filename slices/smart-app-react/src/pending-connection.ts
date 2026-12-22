import {
  completeSignInAfterRedirectHere,
  type ConnectionFailure,
  isInProcessBaseUrl,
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
 * `openDemo`. Its server is the one inside the page, at `IN_PROCESS_BASE_URL`.
 */
type OpenDemo = () => Promise<SmartRuntime>

/**
 * The runtime that reaches the server `connection` names: over the network
 * for any server but the one inside the page (`IN_PROCESS_BASE_URL`), which
 * is the app's demo, and is opened here, the first time anything of it loads.
 */
const runtimeReaching = (
  connection: SmartConnection,
  openDemo: Option.Option<OpenDemo>
): Effect.Effect<SmartRuntime, ConnectionFailure> =>
  isInProcessBaseUrl(connection.fhirBaseUrl)
    ? Option.match(openDemo, {
        onNone: () => Effect.fail({ reason: 'This app has no demo to open.' }),
        onSome: (open) =>
          Effect.tryPromise({
            try: open,
            catch: (cause): ConnectionFailure => ({
              reason: `The demo did not open: ${unknownErrorToString(cause)}`,
            }),
          }).pipe(
            // The page says it is a demo by the server it is connected to.
            Effect.filterOrFail(
              (runtime) => isInProcessBaseUrl(runtime.connection.fhirBaseUrl),
              (): ConnectionFailure => ({
                reason: 'The demo did not open: its server is not the one inside the page.',
              })
            )
          ),
      })
    : Effect.succeed(smartRuntimeFor(connection))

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
    readonly openDemo: Option.Option<OpenDemo>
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
