import {
  SmartHandshake,
  type SmartRuntime,
  SmartRuntimeContext,
  useRedirectToRootOnFailure,
  useSmartHandshake,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { Match } from 'effect'
import { type JSX, useEffect } from 'react'

import { usePendingConnection } from './pending-connection.ts'

/** Props for {@link SmartHandshakeGate}. */
interface SmartHandshakeGateProps {
  /** What the page shows while the connection completes. */
  readonly connecting: JSX.Element
  /**
   * The app over the runtime the completed connection made, where its router
   * is built.
   */
  readonly children: (runtime: SmartRuntime) => JSX.Element
}

/**
 * The app over `runtime`, provided to the tree for `useRunSmart`. The
 * runtime's services are released when this unmounts.
 */
function AppOverRuntime({
  runtime,
  children,
}: {
  readonly runtime: SmartRuntime
  readonly children: (runtime: SmartRuntime) => JSX.Element
}): JSX.Element {
  useEffect(
    () => (): void => {
      void runtime.release()
    },
    [runtime]
  )
  return <SmartRuntimeContext value={runtime}>{children(runtime)}</SmartRuntimeContext>
}

/**
 * Completes the connection the app root has under way (its
 * `PendingConnection`: a sign-in that came back, or the app's demo), and only
 * then renders the app over the one runtime it made, provided to the tree
 * (`useRunSmart`) and handed to `children`, whose router context carries the
 * same runtime. It is the one place a connection completes
 * (`useSmartHandshake`).
 *
 * @remarks
 * The app root is the OAuth redirect target, so its URL carries the
 * callback's `code` and `state` until the handshake reads and takes them
 * out. A router matches the URL and redirects `/` to a route, so an app
 * builds its router in `children`, never above this gate: nothing may
 * rewrite a URL the exchange still reads. A connection that fails shows its
 * error here and goes back to the app root (`useRedirectToRootOnFailure`),
 * which can offer the connect menu; a sign-in's code is single-use, so there
 * is nothing to retry here.
 */
function SmartHandshakeGate({ connecting, children }: SmartHandshakeGateProps): JSX.Element {
  const { completing, launchErrorTag, appRootRedirectUri, onConnected } = usePendingConnection()
  const handshake = useSmartHandshake(completing)
  useRedirectToRootOnFailure(handshake, appRootRedirectUri, launchErrorTag)
  useEffect(() => {
    if (SmartHandshake.$is('Ready')(handshake)) onConnected(handshake.runtime.connection)
  }, [handshake, onConnected])
  return Match.value(handshake).pipe(
    Match.tagsExhaustive({
      Failed: ({ error }) => <ErrorBanner error={error.reason} />,
      Connecting: () => connecting,
      Ready: ({ runtime }) => <AppOverRuntime runtime={runtime}>{children}</AppOverRuntime>,
    })
  )
}

export { SmartHandshakeGate, type SmartHandshakeGateProps }
