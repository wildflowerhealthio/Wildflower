import { withLocalNetworkAccessHint } from '@wildflowerhealthio/fhir-r4-react/smart'
import { Dialog, LinkButton } from '@wildflowerhealthio/react-tundraish'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { ConnectMenu, ConnectProvider } from '@wildflowerhealthio/smart-app-react/connect-menu'
import { type JSX, type ReactNode, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

import { hostOf, useServerConnection } from '../server-session/server-connection.ts'
import { readFailureNoteOf } from '../set-up-apps/failure-notes.ts'

/** The menu's demo servers aren't Wildflower servers, so no app can be added to one. */
const NO_DEMO_SERVERS = [] as const

/** Props for {@link ConnectServerButton}. */
interface ConnectServerButtonProps {
  /** Whether it reads as a link within a sentence, rather than as a button. */
  readonly inline?: boolean
  readonly children: ReactNode
}

/**
 * Opens the choice of a server to connect, and leaves to sign in to the one
 * picked. The dialog is put at the end of the page: the button may stand in a
 * sentence, which can't hold one.
 */
function ConnectServerButton({ inline = false, children }: ConnectServerButtonProps): JSX.Element {
  const { connect, stopConnecting } = useServerConnection()
  const [choosing, setChoosing] = useState(false)
  // Once this is gone from the page, a sign-in still being started is called
  // off: it would take the reader away from wherever they have got to since.
  useEffect(() => stopConnecting, [stopConnecting])
  const choose = (): void => {
    setChoosing(true)
  }
  return (
    <>
      {inline ? (
        <LinkButton onClick={choose}>{children}</LinkButton>
      ) : (
        <button type="button" className="button-2 filled" onClick={choose}>
          {children}
        </button>
      )}
      {createPortal(
        <Dialog
          open={choosing}
          title="Add apps to your server"
          onClose={() => {
            stopConnecting()
            setChoosing(false)
          }}
        >
          {choosing ? (
            <ConnectProvider connect={connect}>
              <ConnectMenu target="wildflower" presetGroups={NO_DEMO_SERVERS} />
            </ConnectProvider>
          ) : null}
        </Dialog>,
        document.body
      )}
    </>
  )
}

/** Props for {@link SignInAgain}. */
interface SignInAgainProps {
  readonly serverUrl: string
  /**
   * Whether the sign-in is to ask for something the server refused the last
   * one, so the server asks again rather than sign in as before.
   */
  readonly toAllowMore?: boolean
}

/** Leaves to sign in to `serverUrl` again, saying why above the button if it can't. */
function SignInAgain({ serverUrl, toAllowMore = false }: SignInAgainProps): JSX.Element {
  const { connect, stopConnecting } = useServerConnection()
  const [problem, setProblem] = useState<string>()
  const [leaving, setLeaving] = useState(false)
  // Once this is gone from the page, a sign-in still being started is called
  // off: it would take the reader away from wherever they have got to since.
  useEffect(() => stopConnecting, [stopConnecting])
  // Back from the server can bring the page back as it was left, mid-leaving.
  useEffect(() => {
    const startOver = ({ persisted }: PageTransitionEvent): void => {
      if (persisted) setLeaving(false)
    }
    window.addEventListener('pageshow', startOver)
    return (): void => {
      window.removeEventListener('pageshow', startOver)
    }
  }, [])
  return (
    <>
      {problem === undefined ? null : <p role="alert">{problem}</p>}
      <button
        type="button"
        className="button-2 filled"
        disabled={leaving}
        onClick={() => {
          setLeaving(true)
          setProblem(undefined)
          void connect(serverUrl, toAllowMore ? 'consent' : undefined).then((reason) => {
            if (reason === undefined) return
            setLeaving(false)
            setProblem(
              withLocalNetworkAccessHint(reason, serverUrl, {
                pageIsSecure: window.location.protocol === 'https:',
              })
            )
          })
        }}
      >
        Sign in again
      </button>
    </>
  )
}

/** Props for {@link SetUpAppsUnread}. */
interface SetUpAppsUnreadProps {
  readonly serverUrl: string
  /** Why what is set up couldn't be read. */
  readonly failure: unknown
  readonly retry: () => unknown
}

/** That what is set up on `serverUrl` couldn't be read, and what to do about it. */
const SetUpAppsUnread = ({ serverUrl, failure, retry }: SetUpAppsUnreadProps): JSX.Element => (
  <>
    <p role="alert">{readFailureNoteOf(failure)}</p>
    {isInsufficientScopeBody(failure) ? (
      <SignInAgain serverUrl={serverUrl} toAllowMore />
    ) : (
      <button
        type="button"
        className="button-2 outline"
        onClick={() => {
          void retry()
        }}
      >
        Try again
      </button>
    )}
  </>
)

/** Says the sign-in to `serverUrl` has ended, with the way to sign in again or to stop. */
function EndedSignIn({ serverUrl }: Pick<SignInAgainProps, 'serverUrl'>): JSX.Element {
  const { disconnect } = useServerConnection()
  return (
    <>
      <p>
        Your sign-in to {hostOf(serverUrl)} has ended.{' '}
        <LinkButton onClick={disconnect}>Disconnect</LinkButton>
      </p>
      <SignInAgain serverUrl={serverUrl} />
    </>
  )
}

export { ConnectServerButton, EndedSignIn, SetUpAppsUnread, SignInAgain }
