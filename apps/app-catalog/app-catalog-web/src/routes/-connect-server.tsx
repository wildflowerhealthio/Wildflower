import { withLocalNetworkAccessHint } from '@wildflowerhealthio/fhir-r4-react/smart'
import { Dialog, LinkButton } from '@wildflowerhealthio/react-tundraish'
import { ConnectMenu } from '@wildflowerhealthio/smart-app-react/connect-menu'
import { type JSX, type ReactNode, useEffect, useState } from 'react'

import { useServerConnection } from '../server-session/server-connection.ts'

/** The menu's demo servers aren't Wildflower servers, so no app can be added to one. */
const NO_DEMO_SERVERS = [] as const

/** Props for {@link ConnectServerButton}. */
interface ConnectServerButtonProps {
  /** Whether it reads as a link within a sentence, rather than as a button. */
  readonly inline?: boolean
  readonly children: ReactNode
}

/** Opens the choice of a server to connect, and leaves to sign in to the one picked. */
function ConnectServerButton({ inline = false, children }: ConnectServerButtonProps): JSX.Element {
  const { connect } = useServerConnection()
  const [choosing, setChoosing] = useState(false)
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
      <Dialog
        open={choosing}
        onClose={() => {
          setChoosing(false)
        }}
      >
        {choosing ? (
          <ConnectMenu target="wildflower" connect={connect} presetGroups={NO_DEMO_SERVERS} />
        ) : null}
      </Dialog>
    </>
  )
}

/** Props for {@link SignInAgain}. */
interface SignInAgainProps {
  readonly serverUrl: string
}

/** Leaves to sign in to `serverUrl` again, saying why under the button if it can't. */
function SignInAgain({ serverUrl }: SignInAgainProps): JSX.Element {
  const { connect } = useServerConnection()
  const [problem, setProblem] = useState<string>()
  const [leaving, setLeaving] = useState(false)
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
          void connect(serverUrl).then((reason) => {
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

export { ConnectServerButton, SignInAgain }
