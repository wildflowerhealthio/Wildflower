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
import { Effect } from 'effect'
import { createContext } from 'react'

/**
 * The connection the app root has under way, which `SmartHandshakeGate`
 * completes and renders the app over: a sign-in that came back to the page
 * ({@link pendingSignIn}), or the demo the reader opened
 * ({@link pendingDemo}). The gate treats both alike.
 */
interface PendingConnection {
  /** Completes the connection into the runtime the app runs over. The gate runs it once. */
  readonly completing: Effect.Effect<SmartRuntime, ConnectionFailure>
  /**
   * Which of `fhir-r4-react/smart`'s `LAUNCH_ERROR_MESSAGES` opens the
   * banner when `completing` fails and the page goes back to the app root.
   */
  readonly launchErrorTag: 'HandshakeFailed' | 'DemoFailed'
  /** The app root, where a connection that fails goes, as `?launchError`. */
  readonly appRootRedirectUri: string
  /** Called once with the server the app is connected to. */
  readonly onConnected: (connection: SmartConnection) => void
}

/**
 * The sign-in the page landed on, completing into a runtime over the
 * network: the code is redeemed (or the self-addressed return accepted) as
 * `landing` says.
 */
const pendingSignIn = (
  landing: SignInLanding,
  onConnected: PendingConnection['onConnected']
): PendingConnection => ({
  appRootRedirectUri: landing.appRootRedirectUri,
  onConnected,
  launchErrorTag: 'HandshakeFailed',
  completing: completeSignInAfterRedirectHere(landing).pipe(
    Effect.map((connection) => smartRuntimeFor(connection)),
    Effect.provide(smartSignInLayer(window))
  ),
})

/**
 * The app's in-browser demo, completing into the runtime `openDemo` resolves
 * to. `openDemo` is first called when the gate runs `completing`, so nothing
 * of a demo loads on a page whose reader has not opened it.
 */
const pendingDemo = (
  openDemo: () => Promise<SmartRuntime>,
  root: Pick<PendingConnection, 'appRootRedirectUri' | 'onConnected'>
): PendingConnection => ({
  ...root,
  launchErrorTag: 'DemoFailed',
  completing: Effect.tryPromise({
    try: openDemo,
    catch: (cause): ConnectionFailure => ({ reason: unknownErrorToString(cause) }),
  }),
})

/** The {@link PendingConnection} `SmartAppRoot` provides for `SmartHandshakeGate`. */
const PendingConnectionContext = createContext<PendingConnection | null>(null)
PendingConnectionContext.displayName = 'PendingConnectionContext'

/** The {@link PendingConnection} `SmartAppRoot` provides; throws outside it. */
const usePendingConnection = (): PendingConnection => useContextOrThrow(PendingConnectionContext)

export {
  pendingDemo,
  pendingSignIn,
  PendingConnectionContext,
  usePendingConnection,
  type PendingConnection,
}
