import type { SignInWindow } from '@wildflowerhealthio/authorization-core/smart-client'
import { Either, Option } from 'effect'
import { type JSX, type ReactNode, useCallback, useMemo, useRef, useState } from 'react'

import { routeOf, type SettledBoot } from './boot.ts'
import { ServerConnection, ServerConnectionContext } from './server-connection.ts'
import { startSignIn } from './sign-in.ts'
import { forgetSignedInServer } from './signed-in-server.ts'

/** The slice of `window` a connection leaves from. A real `Window` satisfies it. */
interface ConnectionPage extends SignInWindow {
  readonly location: SignInWindow['location'] & Pick<Location, 'pathname' | 'search' | 'assign'>
}

/** Props for {@link ServerConnectionProvider}. */
interface ServerConnectionProviderProps {
  /** What the page's load found. */
  readonly boot: SettledBoot
  readonly page: ConnectionPage
  /** The directory the page is served from. */
  readonly basepath: string
  readonly children: ReactNode
}

/** Keeps the page's connection to a server, for every page of the catalog. */
function ServerConnectionProvider({
  boot,
  page,
  basepath,
  children,
}: ServerConnectionProviderProps): JSX.Element {
  const [connection, setConnection] = useState<ServerConnection>(() =>
    boot._tag === 'SignedIn'
      ? ServerConnection.Connected({ session: boot.session })
      : ServerConnection.NotConnected({ signInProblem: boot.signInProblem })
  )
  // The sign-in being started, if it hasn't been called off: a server can take
  // a while to answer, and the reader may have thought better of it by then.
  const attemptUnderWay = useRef<object>(null)
  const connect = useCallback(
    async (serverUrl: string): Promise<string | undefined> => {
      const attempt = {}
      attemptUnderWay.current = attempt
      const returnTo = routeOf(page.location.pathname, page.location.search, basepath)
      const started = await startSignIn(page, basepath, serverUrl, { returnTo })
      if (attemptUnderWay.current !== attempt) return undefined
      return Either.match(started, {
        onLeft: (reason) => reason,
        onRight: (signInUrl) => {
          forgetSignedInServer(page)
          page.location.assign(signInUrl)
          return undefined
        },
      })
    },
    [page, basepath]
  )
  const stopConnecting = useCallback((): void => {
    attemptUnderWay.current = null
  }, [])
  const disconnect = useCallback((): void => {
    stopConnecting()
    setConnection(ServerConnection.NotConnected({ signInProblem: Option.none() }))
    forgetSignedInServer(page)
  }, [page, stopConnecting])
  const expire = useCallback((): void => {
    setConnection((current) =>
      ServerConnection.$is('Connected')(current)
        ? ServerConnection.Expired({ serverUrl: current.session.serverUrl })
        : current
    )
  }, [])
  const actions = useMemo(
    () => ({ connection, connect, stopConnecting, disconnect, expire }),
    [connection, connect, stopConnecting, disconnect, expire]
  )
  return <ServerConnectionContext value={actions}>{children}</ServerConnectionContext>
}

export { ServerConnectionProvider }
export type { ConnectionPage, ServerConnectionProviderProps }
