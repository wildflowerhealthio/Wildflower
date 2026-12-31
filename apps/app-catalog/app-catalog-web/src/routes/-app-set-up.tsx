import type { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  type CatalogAppStanding,
  catalogAppStandingAmong,
  type ClientRegistration,
} from '@wildflowerhealthio/app-catalog-core-js/registration'
import { ConfirmDialog, ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Option } from 'effect'
import { type JSX, useEffect, useRef, useState } from 'react'

import { APP_CATALOG_CLIENT_ID } from '../server-session/registration.ts'
import { useServerConnection } from '../server-session/server-connection.ts'
import type { SignInProblem } from '../server-session/sign-in.ts'
import { changeFailureNoteOf, readFailureNoteOf } from '../set-up-apps/failure-notes.ts'
import { AppChange, useChangeApp, useSetUpApps } from '../set-up-apps/set-up-apps.ts'
import { ConnectServerButton, EndedSignIn, SignInAgain } from './-connect-server.tsx'
import { hostOf, problemTextOf } from './-server-line.tsx'
import styles from './-app-set-up.module.css'

/** The launcher, opened on the server at `serverUrl`. */
const launcherUrlFor = (serverUrl: string): string => {
  const url = new URL('https://launcher.wildflowerhealth.io/')
  url.searchParams.set('iss', serverUrl)
  return url.href
}

/** The standings that offer nothing to do, whatever the server holds. */
type StandingWithNothingToDo = Exclude<
  CatalogAppStanding['_tag'],
  'NotAdded' | 'Added' | 'AddedOutsideCatalog'
>

/** Why there is nothing to add for an app that stands so. */
const NOTHING_TO_ADD: Readonly<Record<StandingWithNothingToDo, string>> = {
  StartsFromItsOwnApp: 'This app connects from its own device. There’s nothing to add here.',
  ConfirmedAtFirstSignIn:
    'There’s nothing to add in advance. Your server asks you to approve this app the first time you sign in to it.',
  IncompleteEntry:
    'This app can’t be added: its catalog entry is missing something. Its publisher can fix it.',
  HeldByAnotherApp: 'This app can’t be added: another app on your server already uses its ID.',
}

/** Props for {@link AddApp} and {@link SetUpApp}. */
interface AppOnServerProps {
  readonly app: AppCatalog.App
  /** What Add sends, and whose client Remove deletes. */
  readonly clientMetadata: ClientRegistration.ClientMetadata
  readonly serverUrl: string
  readonly changeApp: ReturnType<typeof useChangeApp>
}

/** Props for {@link ChangeFailure}. */
interface ChangeFailureProps {
  readonly changeApp: AppOnServerProps['changeApp']
  readonly serverUrl: string
  /** The change offered here: another's failure says nothing, since the app now stands as it asked. */
  readonly offered: AppChange['_tag']
}

/**
 * Why the change offered here failed, if it was tried. A change whose answer
 * was lost can have worked all the same, and then the app stands as asked and
 * the other change is the one offered.
 */
const ChangeFailure = ({ changeApp, serverUrl, offered }: ChangeFailureProps): JSX.Element | null =>
  changeApp.isError && changeApp.variables._tag === offered ? (
    <>
      <p role="alert">{changeFailureNoteOf(changeApp.variables, changeApp.error)}</p>
      {isInsufficientScopeBody(changeApp.error) ? <SignInAgain serverUrl={serverUrl} /> : null}
    </>
  ) : null

/** Props for {@link StandingLine}. */
interface StandingLineProps {
  /** Whether a change the reader just made is what it says. */
  readonly justChanged: boolean
  readonly children: string
}

/**
 * Where the app stands. A change takes away the button that was pressed, so
 * the line that says what came of it takes the focus, and is read out.
 */
function StandingLine({ justChanged, children }: StandingLineProps): JSX.Element {
  const line = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (justChanged) line.current?.focus()
  }, [justChanged])
  return (
    <p ref={line} role="status" tabIndex={-1} className={styles['app-set-up__standing']}>
      {children}
    </p>
  )
}

/** Props for {@link AddApp}. */
interface AddAppProps extends AppOnServerProps {
  /** Whether the reader has signed in to the app before, without it being added. */
  readonly signedInBefore: boolean
}

/** Offers to add `app`, saying what that allows it. */
function AddApp({
  app,
  clientMetadata,
  serverUrl,
  changeApp,
  signedInBefore,
}: AddAppProps): JSX.Element {
  const host = hostOf(serverUrl)
  return (
    <>
      {changeApp.variables?._tag === 'Remove' ? (
        <StandingLine justChanged>{`${app.name} was removed from ${host}.`}</StandingLine>
      ) : null}
      <p>
        {signedInBefore
          ? `You’ve signed in to ${app.name} on ${host} before. Add it so your launcher can open it.`
          : `Adding it lets ${app.name} ask for the access listed below. You still approve it the first time you sign in to it.`}
      </p>
      <ChangeFailure changeApp={changeApp} serverUrl={serverUrl} offered="Add" />
      <button
        type="button"
        className="button-2 filled"
        disabled={changeApp.isPending}
        onClick={() => {
          changeApp.mutate(AppChange.Add({ clientMetadata }))
        }}
      >
        {changeApp.isPending && changeApp.variables._tag === 'Add' ? 'Adding…' : `Add to ${host}`}
      </button>
    </>
  )
}

/** Says `app` is set up, with the way back to the launcher, and Remove, which asks first. */
function SetUpApp({ app, clientMetadata, serverUrl, changeApp }: AppOnServerProps): JSX.Element {
  const [confirming, setConfirming] = useState(false)
  const host = hostOf(serverUrl)
  // Whether or not the answer to it was lost: the app stands as it asked.
  const justAdded = changeApp.variables?._tag === 'Add'
  const stopConfirming = (): void => {
    setConfirming(false)
  }
  return (
    <>
      <StandingLine justChanged={justAdded}>
        {justAdded ? `${app.name} is set up on ${host}.` : `Set up on ${host}.`}
      </StandingLine>
      {clientMetadata.client_id === APP_CATALOG_CLIENT_ID ? (
        <p>It’s the app you’re using now, so it can’t be removed from here.</p>
      ) : (
        <>
          <ChangeFailure changeApp={changeApp} serverUrl={serverUrl} offered="Remove" />
          <div className={styles['app-set-up__buttons']}>
            <a href={launcherUrlFor(serverUrl)}>Go to your launcher</a>
            <button
              type="button"
              className="button-2 outline"
              onClick={() => {
                setConfirming(true)
              }}
            >
              Remove
            </button>
          </div>
          <ConfirmDialog
            open={confirming}
            title={`Remove ${app.name}?`}
            confirmLabel={changeApp.isPending ? 'Removing…' : 'Remove'}
            destructive
            pending={changeApp.isPending}
            onConfirm={() => {
              changeApp.mutate(AppChange.Remove({ clientMetadata }), { onSettled: stopConfirming })
            }}
            onCancel={stopConfirming}
          >
            It will be signed out everywhere. Records it saved stay on your server.
          </ConfirmDialog>
        </>
      )}
    </>
  )
}

/** Props for {@link OnConnectedServer}. */
interface OnConnectedServerProps {
  readonly app: AppCatalog.App
  readonly serverUrl: string
}

/** What can be done with `app` on the connected server, by where it stands there. */
function OnConnectedServer({ app, serverUrl }: OnConnectedServerProps): JSX.Element {
  const setUpApps = useSetUpApps()
  const changeApp = useChangeApp()
  if (setUpApps.data === undefined) {
    return setUpApps.isPending ? (
      <p>Checking {hostOf(serverUrl)}…</p>
    ) : (
      <>
        <p role="alert">{readFailureNoteOf(setUpApps.error)}</p>
        {isInsufficientScopeBody(setUpApps.error) ? (
          <SignInAgain serverUrl={serverUrl} />
        ) : (
          <button
            type="button"
            className="button-2 outline"
            onClick={() => {
              void setUpApps.refetch()
            }}
          >
            Try again
          </button>
        )}
      </>
    )
  }
  const standing = catalogAppStandingAmong(setUpApps.data, app)
  switch (standing._tag) {
    case 'NotAdded':
    case 'AddedOutsideCatalog':
      return (
        <AddApp
          app={app}
          clientMetadata={standing.clientMetadata}
          serverUrl={serverUrl}
          changeApp={changeApp}
          signedInBefore={standing._tag === 'AddedOutsideCatalog'}
        />
      )
    case 'Added':
      return (
        <SetUpApp
          app={app}
          clientMetadata={standing.clientMetadata}
          serverUrl={serverUrl}
          changeApp={changeApp}
        />
      )
    case 'StartsFromItsOwnApp':
    case 'ConfirmedAtFirstSignIn':
    case 'IncompleteEntry':
    case 'HeldByAnotherApp':
      return <p>{NOTHING_TO_ADD[standing._tag]}</p>
  }
}

/** Props for {@link WithoutServer}. */
interface WithoutServerProps {
  readonly app: AppCatalog.App
  /** Why a sign-in failed before the page loaded, if one did. */
  readonly signInProblem: Option.Option<SignInProblem>
}

/** Offers to connect a server to add `app` to, unless there is nothing to add wherever it goes. */
function WithoutServer({ app, signInProblem }: WithoutServerProps): JSX.Element {
  const standing = catalogAppStandingAmong([], app)
  return standing._tag === 'NotAdded' ||
    standing._tag === 'Added' ||
    standing._tag === 'AddedOutsideCatalog' ? (
    <>
      <ErrorBanner error={Option.getOrNull(Option.map(signInProblem, problemTextOf))} />
      <ConnectServerButton>Connect your server to add it</ConnectServerButton>
    </>
  ) : (
    <p>{NOTHING_TO_ADD[standing._tag]}</p>
  )
}

/** What can be done with `app` on the reader’s server, or how to connect one first. */
function AppSetUp({ app }: { readonly app: AppCatalog.App }): JSX.Element {
  const { connection } = useServerConnection()
  return (
    <section className={styles['app-set-up']} aria-label="On your server">
      {connection._tag === 'NotConnected' ? (
        <WithoutServer app={app} signInProblem={connection.signInProblem} />
      ) : null}
      {connection._tag === 'Connected' ? (
        // Keyed by the app, so another app's page starts with no change made.
        <OnConnectedServer key={app.id} app={app} serverUrl={connection.session.serverUrl} />
      ) : null}
      {connection._tag === 'Expired' ? <EndedSignIn serverUrl={connection.serverUrl} /> : null}
    </section>
  )
}

export { AppSetUp }
