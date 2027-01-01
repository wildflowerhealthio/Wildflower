import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react'

import {
  insecureTargetReason,
  withLocalNetworkAccessHint,
} from '@wildflowerhealthio/fhir-r4-react/smart'

import { ConnectContext, type ConnectOrigin, type ConnectState } from './connect-context.ts'
import { LaunchPage } from './launch-page.tsx'

/** Props for {@link ConnectProvider}. */
interface ConnectProviderProps {
  /**
   * Sign in to the server at `url`, a FHIR base in `normalizeServerUrl`'s
   * canonical form. Resolves to a problem to show, or `undefined` once the page
   * is leaving for the authorization server; a rejection is shown as its message.
   */
  readonly connect: (url: string) => Promise<string | undefined>
  /**
   * The server to sign in to as soon as the page opens, if any, unless the
   * reader came back to this page by Back or Forward. Read on mount only, so a later
   * render that points the page somewhere else (a pick writes `?server=`) does
   * not start a second sign-in.
   */
  readonly signInOnArrivalTo?: string
  /** The page with the menu in it, drawn whenever there is something for the reader to do. */
  readonly children: ReactNode
}

/**
 * Whether Back or Forward brought the reader to this very page, by the browser's
 * own record of the load. Back to another of the app's pages that then sent them
 * here to sign in isn't: the record names the address that was loaded.
 */
const cameBackToThisPage = (): boolean =>
  performance
    .getEntriesByType('navigation')
    .some(
      (pageLoad) =>
        'type' in pageLoad &&
        pageLoad.type === 'back_forward' &&
        new URL(pageLoad.name).pathname === window.location.pathname
    )

/**
 * Runs every sign-in of a page with a `ConnectMenu` on it, through one state.
 *
 * @remarks
 * **On arrival.** With `signInOnArrivalTo`, the page opens as `LaunchPage`, the
 * loading screen the sign-in leaves from and comes back to, and `children` is
 * drawn only if the reader is needed: the sign-in failed, or they came Back.
 *
 * **Back is never a sign-in.** The sign-in on arrival leaves this page in the
 * history, so Back from the server's sign-in page, or from the signed-in app,
 * loads it again. Signing in again would send the reader straight forward to
 * where they just left, so it then opens `idle`, on `children`, whose menu offers
 * the same server one press away. Back to a page at another address, which then
 * sends the reader here to sign in, does sign in. A signed-in page at this same
 * address (Authorization's) can't be told apart, and waits for that press too.
 *
 * **One at a time.** A connect that settles with nothing to show stays in
 * flight: the page is on its way to the authorization server, and a second
 * click would start a second sign-in over the first. A page the browser restores
 * from its back-forward cache (Back at the authorization server) comes back
 * `idle`, so it is usable again.
 *
 * On an https page, a plain-http server that is not loopback is refused before
 * connecting, with `insecureTargetReason`'s explanation: the browser would block
 * every request to it. Any problem with a loopback server is followed there by
 * the Local Network Access hint (`withLocalNetworkAccessHint`), since Chrome's
 * prompt for it looks like any other network failure.
 */
function ConnectProvider({
  connect,
  signInOnArrivalTo,
  children,
}: ConnectProviderProps): JSX.Element {
  const [state, setState] = useState<ConnectState>(() =>
    signInOnArrivalTo === undefined || cameBackToThisPage()
      ? { kind: 'idle' }
      : { kind: 'signing-in-on-arrival' }
  )

  /** Sign in to `serverUrl`, showing a problem at `from` if the page isn't leaving. */
  const signInTo = (serverUrl: string, from: ConnectOrigin): void => {
    // Read when the connect starts, not at import: whether this page is the
    // published (https) one.
    const pageIsSecure = window.location.protocol === 'https:'
    // `connect` runs inside the chain, so one that throws rather than rejecting
    // is reported too, not left in flight.
    void Promise.resolve()
      .then(() => insecureTargetReason(serverUrl, { pageIsSecure }) ?? connect(serverUrl))
      .catch((error: unknown) => (error instanceof Error ? error.message : String(error)))
      .then((problem) => {
        if (problem === undefined) return
        const message = withLocalNetworkAccessHint(problem, serverUrl, { pageIsSecure })
        setState({ kind: 'error', message, from })
      })
  }

  // Once: the ref holds under StrictMode's second effect run.
  const arrived = useRef(false)
  useEffect(() => {
    if (arrived.current) return
    arrived.current = true
    if (state.kind === 'signing-in-on-arrival' && signInOnArrivalTo !== undefined) {
      signInTo(signInOnArrivalTo, 'chosen-server')
    }
    // Mount only, by design: see `signInOnArrivalTo`.
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, [])

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent): void => {
      if (event.persisted) setState({ kind: 'idle' })
    }
    window.addEventListener('pageshow', onPageShow)
    return (): void => {
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [])

  if (state.kind === 'signing-in-on-arrival') return <LaunchPage />

  return (
    <ConnectContext
      value={{
        state,
        connectTo: (serverUrl, from) => {
          setState({ kind: 'launching', from })
          signInTo(serverUrl, from)
        },
      }}
    >
      {children}
    </ConnectContext>
  )
}

export { ConnectProvider }
export type { ConnectProviderProps }
