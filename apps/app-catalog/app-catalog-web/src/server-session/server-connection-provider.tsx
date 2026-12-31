import type { SignInWindow } from '@wildflowerhealthio/authorization-core/smart-client'
import { Either, Option } from 'effect'
import { type JSX, type ReactNode, useCallback, useMemo, useState } from 'react'

import { type Boot, routeOf } from './boot.ts'
import { ServerConnection, ServerConnectionContext } from './server-connection.ts'
import { startSignIn } from './sign-in.ts'

/** The slice of `window` a connection leaves from and rewrites. A real `Window` satisfies it. */
interface ConnectionPage extends SignInWindow {
  readonly location: SignInWindow['location'] & Pick<Location, 'pathname' | 'search' | 'assign'>
}

/** Props for {@link ServerConnectionProvider}. */
interface ServerConnectionProviderProps {
  /** What the page's load found. */
  readonly boot: Exclude<Boot, { readonly _tag: 'Leaving' }>
  readonly page: ConnectionPage
  /** The directory the page is served from. */
  readonly basepath: string
  /** Takes `?iss=` out of the address bar. */
  readonly forgetServerInUrl: () => void
  readonly children: ReactNode
}

/** Keeps the page's connection to a server, for every page of the catalog. */
function ServerConnectionProvider({
  boot,
  page,
  basepath,
  forgetServerInUrl,
  children,
}: ServerConnectionProviderProps): JSX.Element {
  const [connection, setConnection] = useState<ServerConnection>(() =>
    boot._tag === 'SignedIn'
      ? ServerConnection.Connected({ session: boot.session })
      : ServerConnection.NotConnected({ signInProblem: boot.signInProblem })
  )
  const connect = useCallback(
    async (serverUrl: string): Promise<string | undefined> => {
      const returnTo = routeOf(page.location.pathname, page.location.search, basepath)
      const started = await startSignIn(page, basepath, serverUrl, { returnTo })
      return Either.match(started, {
        onLeft: (reason) => reason,
        onRight: (signInUrl) => {
          page.location.assign(signInUrl)
          return undefined
        },
      })
    },
    [page, basepath]
  )
  const disconnect = useCallback((): void => {
    setConnection(ServerConnection.NotConnected({ signInProblem: Option.none() }))
    forgetServerInUrl()
  }, [forgetServerInUrl])
  const expire = useCallback((): void => {
    setConnection((current) =>
      ServerConnection.$is('Connected')(current)
        ? ServerConnection.Expired({ serverUrl: current.session.serverUrl })
        : current
    )
  }, [])
  const actions = useMemo(
    () => ({ connection, connect, disconnect, expire }),
    [connection, connect, disconnect, expire]
  )
  return <ServerConnectionContext value={actions}>{children}</ServerConnectionContext>
}

export { ServerConnectionProvider }
export type { ConnectionPage, ServerConnectionProviderProps }
