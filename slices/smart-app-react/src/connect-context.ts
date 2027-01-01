import { createContext, use } from 'react'

/**
 * Which control a connect started from: the chosen server's row at the top of
 * the menu, or a pick further down. A sign-in on arrival is to the chosen
 * server, so its problem shows there.
 */
type ConnectOrigin = 'chosen-server' | 'pick'

/**
 * Where the page's connect flow is: idle, signing in by itself on arrival,
 * redirecting to a server the reader picked, or showing an error they can retry
 * from.
 *
 * @remarks
 * `error` covers an `unreachable` or `unusable` probe, a failed connect and a
 * problem the page's sign-in reports. `from` places the error beside the control
 * it came from, and names the button "Taking you to sign in…" while its own
 * connect is in flight.
 */
type ConnectState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'signing-in-on-arrival' }
  | { readonly kind: 'launching'; readonly from: ConnectOrigin }
  | { readonly kind: 'error'; readonly message: string; readonly from: ConnectOrigin }

/** What `ConnectProvider` gives the menu under it. */
interface Connecting {
  readonly state: ConnectState
  /** Sign in to the server at `serverUrl`, for the control at `from`. */
  readonly connectTo: (serverUrl: string, from: ConnectOrigin) => void
}

const ConnectContext = createContext<Connecting | undefined>(undefined)

/**
 * The page's connect flow.
 *
 * @throws When no `ConnectProvider` is above
 */
const useConnecting = (): Connecting => {
  const connecting = use(ConnectContext)
  if (connecting === undefined) throw new Error('ConnectMenu needs a ConnectProvider above it')
  return connecting
}

export { ConnectContext, useConnecting }
export type { ConnectOrigin, ConnectState }
