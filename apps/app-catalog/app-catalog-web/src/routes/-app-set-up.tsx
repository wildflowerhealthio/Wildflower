import type { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  type CatalogAppStanding,
  catalogAppStandingAmong,
  type ClientRegistration,
} from '@wildflowerhealthio/app-catalog-core-js/registration'
import { type JSX, useState } from 'react'

import { APP_CATALOG_CLIENT_ID } from '../server-session/registration.ts'
import { useServerConnection } from '../server-session/server-connection.ts'
import { changeFailureNoteOf, readFailureNoteOf } from '../set-up-apps/failure-notes.ts'
import { AppChange, useChangeApp, useSetUpApps } from '../set-up-apps/set-up-apps.ts'
import { ConnectServerButton, SignInAgain } from './-connect-server.tsx'
import { hostOf } from './-server-line.tsx'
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

/** Why the last change failed, if it did. */
const ChangeFailure = ({ changeApp }: Pick<AppOnServerProps, 'changeApp'>): JSX.Element | null =>
  changeApp.isError ? (
    <p role="alert">{changeFailureNoteOf(changeApp.variables, changeApp.error)}</p>
  ) : null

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
      <p>
        {signedInBefore
          ? `You’ve signed in to ${app.name} on ${host} before. Add it so your launcher can open it.`
          : `Adding it lets ${app.name} ask for the access listed below. You still approve it the first time you sign in to it.`}
      </p>
      <ChangeFailure changeApp={changeApp} />
      <button
        type="button"
        className="button-2 filled"
        disabled={changeApp.isPending}
        onClick={() => {
          changeApp.mutate(AppChange.Add({ clientMetadata }))
        }}
      >
        {changeApp.isPending ? 'Adding…' : `Add to ${host}`}
      </button>
    </>
  )
}

/** Says `app` is set up, with the way back to the launcher, and Remove, which asks first. */
function SetUpApp({ app, clientMetadata, serverUrl, changeApp }: AppOnServerProps): JSX.Element {
  const [confirming, setConfirming] = useState(false)
  const host = hostOf(serverUrl)
  const justAdded = changeApp.isSuccess && changeApp.variables._tag === 'Add'
  return (
    <>
      <p role="status">{justAdded ? `${app.name} is set up on ${host}.` : `Set up on ${host}.`}</p>
      {clientMetadata.client_id === APP_CATALOG_CLIENT_ID ? (
        <p>It’s the app you’re using now, so it can’t be removed from here.</p>
      ) : (
        <>
          {confirming ? (
            <p>
              Remove it? It will be signed out everywhere. Records it saved stay on your server.
            </p>
          ) : null}
          <ChangeFailure changeApp={changeApp} />
          <div className={styles['app-set-up__buttons']}>
            {confirming ? null : <a href={launcherUrlFor(serverUrl)}>Go to your launcher</a>}
            <button
              type="button"
              className={confirming ? 'button-2 outline accent-red' : 'button-2 outline'}
              disabled={changeApp.isPending}
              onClick={() => {
                if (!confirming) {
                  setConfirming(true)
                  return
                }
                changeApp.mutate(AppChange.Remove({ clientMetadata }), {
                  onSettled: () => {
                    setConfirming(false)
                  },
                })
              }}
            >
              {changeApp.isPending ? 'Removing…' : 'Remove'}
            </button>
            {confirming ? (
              <button
                type="button"
                className="button-2 outline"
                disabled={changeApp.isPending}
                onClick={() => {
                  setConfirming(false)
                }}
              >
                Cancel
              </button>
            ) : null}
          </div>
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
        <button
          type="button"
          className="button-2 outline"
          onClick={() => {
            void setUpApps.refetch()
          }}
        >
          Try again
        </button>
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

/** Offers to connect a server to add `app` to, unless there is nothing to add wherever it goes. */
function WithoutServer({ app }: { readonly app: AppCatalog.App }): JSX.Element {
  const standing = catalogAppStandingAmong([], app)
  return standing._tag === 'NotAdded' ||
    standing._tag === 'Added' ||
    standing._tag === 'AddedOutsideCatalog' ? (
    <ConnectServerButton>Connect your server to add it</ConnectServerButton>
  ) : (
    <p>{NOTHING_TO_ADD[standing._tag]}</p>
  )
}

/** What can be done with `app` on the reader’s server, or how to connect one first. */
function AppSetUp({ app }: { readonly app: AppCatalog.App }): JSX.Element {
  const { connection } = useServerConnection()
  return (
    <section className={styles['app-set-up']} aria-label="On your server">
      {connection._tag === 'NotConnected' ? <WithoutServer app={app} /> : null}
      {connection._tag === 'Connected' ? (
        // Keyed by the app, so another app's page starts with no change made.
        <OnConnectedServer key={app.id} app={app} serverUrl={connection.session.serverUrl} />
      ) : null}
      {connection._tag === 'Expired' ? (
        <>
          <p>Your sign-in to {hostOf(connection.serverUrl)} has ended.</p>
          <SignInAgain serverUrl={connection.serverUrl} />
        </>
      ) : null}
    </section>
  )
}

export { AppSetUp }
