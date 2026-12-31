import { withLocalNetworkAccessHint } from '@wildflowerhealthio/fhir-r4-react/smart'
import { ErrorBanner, LinkButton } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import type { JSX } from 'react'

import { useServerConnection } from '../server-session/server-connection.ts'
import type { SignInProblem } from '../server-session/sign-in.ts'
import { useSetUpApps } from '../set-up-apps/set-up-apps.ts'
import { ConnectServerButton, EndedSignIn, SetUpAppsUnread } from './-connect-server.tsx'
import styles from './-server-line.module.css'

/** The host of the server at `serverUrl`, as a reader knows it. */
const hostOf = (serverUrl: string): string => new URL(serverUrl).host

/** Why a sign-in failed before the page loaded, naming the server where that is known. */
const problemTextOf = ({ reason, serverUrl }: SignInProblem): string =>
  serverUrl.pipe(
    Option.map(
      (url) =>
        `Couldn’t connect ${hostOf(url)}. ${withLocalNetworkAccessHint(reason, url, {
          pageIsSecure: window.location.protocol === 'https:',
        })}`
    ),
    Option.getOrElse(() => `Couldn’t connect your server. ${reason}`)
  )

/** Which server the page adds apps to, and, when it can't be read, that what is set up there is unknown. */
function ConnectedServerLine({ serverUrl }: { readonly serverUrl: string }): JSX.Element {
  const { disconnect } = useServerConnection()
  const { data: setUpApps, error, isError, refetch } = useSetUpApps()
  return (
    <div className={styles['server-line']}>
      <p>
        Adding apps to <strong>{hostOf(serverUrl)}</strong>.{' '}
        <LinkButton onClick={disconnect}>Disconnect</LinkButton>
      </p>
      {isError && setUpApps === undefined ? (
        <SetUpAppsUnread serverUrl={serverUrl} failure={error} retry={refetch} />
      ) : null}
    </div>
  )
}

/** Which server the page adds apps to, or the offer to connect one. */
function ServerLine(): JSX.Element {
  const { connection } = useServerConnection()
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
      return <ConnectedServerLine serverUrl={connection.session.serverUrl} />
    case 'Expired':
      return (
        <div className={styles['server-line']}>
          <EndedSignIn serverUrl={connection.serverUrl} />
        </div>
      )
  }
}

export { hostOf, problemTextOf, ServerLine }
