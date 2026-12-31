import { ErrorBanner, LinkButton } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import type { JSX } from 'react'

import { useServerConnection } from '../server-session/server-connection.ts'
import type { SignInProblem } from '../server-session/sign-in.ts'
import { ConnectServerButton, SignInAgain } from './-connect-server.tsx'
import styles from './-server-line.module.css'

/** The host of the server at `serverUrl`, as a reader knows it. */
const hostOf = (serverUrl: string): string => new URL(serverUrl).host

/** Why a sign-in failed before the page loaded, naming the server where that is known. */
const problemTextOf = ({ reason, serverUrl }: SignInProblem): string =>
  `Couldn’t connect ${serverUrl.pipe(
    Option.map(hostOf),
    Option.getOrElse(() => 'your server')
  )}. ${reason}`

/** Which server the page adds apps to, or the offer to connect one. */
function ServerLine(): JSX.Element {
  const { connection, disconnect } = useServerConnection()
  switch (connection._tag) {
    case 'NotConnected':
      return (
        <div className={styles['server-line']}>
          <ErrorBanner
            error={Option.getOrNull(Option.map(connection.signInProblem, problemTextOf))}
          />
          <p>
            Browse freely, or <ConnectServerButton inline>connect your server</ConnectServerButton>{' '}
            to add apps to it.
          </p>
        </div>
      )
    case 'Connected':
      return (
        <p className={styles['server-line']}>
          Adding apps to <strong>{hostOf(connection.session.serverUrl)}</strong>.{' '}
          <LinkButton onClick={disconnect}>Disconnect</LinkButton>
        </p>
      )
    case 'Expired':
      return (
        <div className={styles['server-line']}>
          <p>Your sign-in to {hostOf(connection.serverUrl)} has ended.</p>
          <SignInAgain serverUrl={connection.serverUrl} />
        </div>
      )
  }
}

export { hostOf, problemTextOf, ServerLine }
