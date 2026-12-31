import { type UseQueryResult, useQuery } from '@tanstack/react-query'
import { type AppCatalog, search } from '@wildflowerhealthio/app-catalog-core-js'
import {
  type CatalogAppStanding,
  CatalogReading,
  HomeScreen,
  HomeScreenText,
} from '@wildflowerhealthio/apps-core-js'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ConfirmDialog, TextField } from '@wildflowerhealthio/react-tundraish'
import { Array, Match, Option, String } from 'effect'
import { type JSX, useEffect, useRef, useState } from 'react'

import { AddAppDialog } from '../../../catalog-apps/add-app-dialog.tsx'
import {
  type CatalogAppChange,
  type CatalogAppChanges,
  type CatalogEntry,
  entryKeyOf,
  homeScreenEntryOf,
  useCatalogAppChanges,
  useCatalogAppStandings,
} from '../../../catalog-apps/catalog-app-changes.ts'
import { CatalogAppIcon } from '../../../catalog-apps/catalog-app-icon.tsx'
import {
  noteForBrowseRow,
  changeFailureNoteOf,
  readIsForbidden,
  tookEffect,
} from '../../../catalog-apps/catalog-app-notes.ts'
import { HomeScreenFollowUpNote } from '../../../catalog-apps/home-screen-follow-up-note.tsx'
import { homeScreenQueryOptions } from '../../../home-screen/home-screen-query.ts'
import { HomeScreenSaveNotice } from '../../../home-screen/home-screen-save-notice.tsx'
import { useRunAuthed } from '../../../router-context.ts'
import styles from './-catalog-browser.module.css'

/**
 * The most apps of one catalog the page lists at once, so a catalog listing
 * thousands keeps the page usable; a search finds the rest.
 */
const MOST_APPS_SHOWN_PER_CATALOG = 50

/**
 * How the page names the catalog at `baseUrl`: its host and path, without the
 * scheme or the trailing slash, so two catalogs on one host stay apart.
 */
const catalogNameOf = ({ host, pathname }: URL): string =>
  String.replace(/\/$/, '')(`${host}${pathname}`)

/** Props for {@link CatalogAppActions}. */
interface CatalogAppActionsProps {
  readonly entryKey: string
  readonly app: AppCatalog.App
  readonly catalogBaseUrl: URL
  readonly standing: UseQueryResult<CatalogAppStanding>
  /** Whether the home screen shows the app, once the home screen is read. */
  readonly onHomeScreen: Option.Option<boolean>
  readonly catalogAppChanges: CatalogAppChanges
  /** Asks the Owner to confirm adding the app, showing what the change sends. */
  readonly askToAddApp: (change: CatalogAppChange) => void
  /** Asks the Owner to confirm removing the app. */
  readonly askToRemoveApp: (change: CatalogAppChange) => void
}

/**
 * What a row offers for its app, by where it stands: Add for an app not
 * added, or added outside the catalog; Remove for one on the server, and Add
 * to home screen besides when the home screen doesn't show it; Add to home
 * screen alone for one that comes with the server; Try again for
 * a read that failed other than for permission; nothing otherwise. Each
 * button's accessible name carries the app's name. Every button waits while
 * any change is in flight.
 */
function CatalogAppActions({
  entryKey,
  app,
  catalogBaseUrl,
  standing,
  onHomeScreen,
  catalogAppChanges: { isChanging, entryKeyBeingAdded, entryKeyBeingRemoved, putOnHomeScreen },
  askToAddApp,
  askToRemoveApp,
}: CatalogAppActionsProps): JSX.Element | null {
  const isBeingAdded = Option.contains(entryKeyBeingAdded, entryKey)
  const isBeingRemoved = Option.contains(entryKeyBeingRemoved, entryKey)
  const addButtonFor = (change: CatalogAppChange): JSX.Element => (
    <button
      key="add"
      type="button"
      className="button-3 outline"
      data-action="add"
      aria-label={isBeingAdded ? `Adding ${app.name}…` : `Add ${app.name}`}
      disabled={isChanging}
      onClick={() => {
        askToAddApp(change)
      }}
    >
      {isBeingAdded ? 'Adding…' : 'Add'}
    </button>
  )
  const removeButtonFor = (change: CatalogAppChange): JSX.Element => (
    <button
      key="remove"
      type="button"
      className="button-3 outline accent-red"
      data-action="remove"
      aria-label={isBeingRemoved ? `Removing ${app.name}…` : `Remove ${app.name}`}
      disabled={isChanging}
      onClick={() => {
        askToRemoveApp(change)
      }}
    >
      {isBeingRemoved ? 'Removing…' : 'Remove'}
    </button>
  )
  const addToHomeScreenButton = Option.contains(onHomeScreen, false) ? (
    <button
      key="home-screen"
      type="button"
      className="button-3 outline"
      data-action="home-screen"
      aria-label={`Add ${app.name} to home screen`}
      disabled={isChanging}
      onClick={() => {
        putOnHomeScreen({ catalogBaseUrl, app })
      }}
    >
      Add to home screen
    </button>
  ) : null
  return Match.value(standing).pipe(
    Match.when({ status: 'pending' }, () => (
      <span className={styles['catalog-browser__checking']}>Checking…</span>
    )),
    Match.when({ status: 'error' }, ({ error, refetch, isFetching }) =>
      readIsForbidden(error) ? null : (
        <button
          type="button"
          className="button-3 outline"
          aria-label={`Try again for ${app.name}`}
          disabled={isFetching}
          onClick={() => {
            void refetch()
          }}
        >
          Try again
        </button>
      )
    ),
    Match.when({ status: 'success' }, ({ data: shownStanding }) =>
      Match.value(shownStanding).pipe(
        Match.tag('NotAdded', ({ clientMetadata }) =>
          addButtonFor({ catalogBaseUrl, app, clientMetadata })
        ),
        Match.tag('AddedOutsideCatalog', ({ clientMetadata }) => (
          <>
            {addButtonFor({ catalogBaseUrl, app, clientMetadata })}
            {removeButtonFor({ catalogBaseUrl, app, clientMetadata })}
          </>
        )),
        Match.tag('Added', ({ clientMetadata }) => (
          <>
            {addToHomeScreenButton}
            {removeButtonFor({ catalogBaseUrl, app, clientMetadata })}
          </>
        )),
        Match.tag('ComesWithServer', () => addToHomeScreenButton),
        Match.orElse(() => null)
      )
    ),
    Match.exhaustive
  )
}

/** Props for {@link CatalogAppNote}. */
interface CatalogAppNoteProps {
  readonly entryKey: string
  readonly standing: UseQueryResult<CatalogAppStanding>
  readonly onHomeScreen: Option.Option<boolean>
  readonly catalogAppChanges: CatalogAppChanges
}

/**
 * A row's note beneath its publisher: why its last change failed, as an
 * alert, the server's own words after it as detail, unless the app's
 * standing shows the change took effect; otherwise where its app stands,
 * once read.
 */
function CatalogAppNote({
  entryKey,
  standing,
  onHomeScreen,
  catalogAppChanges,
}: CatalogAppNoteProps): JSX.Element | null {
  return catalogAppChanges.failureOf(entryKey).pipe(
    Option.filter((failure) => !tookEffect(failure, standing)),
    Option.map(changeFailureNoteOf),
    Option.match({
      onSome: ({ message, serverSaid }) => (
        <span
          className={cn(styles['catalog-browser__note'], styles['catalog-browser__note--failure'])}
          role="alert"
        >
          {message}
          {serverSaid.pipe(
            Option.map((detail) => (
              <span key="server-said" className={styles['catalog-browser__server-said']}>
                {' '}
                Your server said: {detail}
              </span>
            )),
            Option.getOrNull
          )}
        </span>
      ),
      onNone: () =>
        noteForBrowseRow(standing, onHomeScreen).pipe(
          Option.map((message) => (
            <span key="standing" className={styles['catalog-browser__note']}>
              {message}
            </span>
          )),
          Option.getOrNull
        ),
    })
  )
}

/** Props for {@link CatalogAppRow}. */
interface CatalogAppRowProps {
  readonly catalogBaseUrl: URL
  readonly app: AppCatalog.App
  readonly standing: UseQueryResult<CatalogAppStanding>
  readonly onHomeScreen: Option.Option<boolean>
  readonly catalogAppChanges: CatalogAppChanges
  readonly askToAddApp: (change: CatalogAppChange) => void
  readonly askToRemoveApp: (change: CatalogAppChange) => void
}

/**
 * One app of a catalog as a row: its icon beside its name, short
 * description, publisher and a note on where it stands or why its last
 * change failed, then what the row offers (`CatalogAppActions`): beside the
 * text from 768px, under it below. The name wraps rather than truncating,
 * since a catalog is for telling apps apart.
 *
 * Only the name links to the app's help page, when it has one, so the note
 * is never part of a link. When a change to the app settles, focus moves to
 * the action the change asked for, as the button pressed is gone or was
 * disabled meanwhile; a row that goes, a search narrowing it away, drops the
 * request so it can't take focus later.
 *
 * The page's own markup rather than `ItemList`: an `ItemList` row truncates
 * its title to one line and keeps its actions beside the text at every
 * width, which leaves a phone's row a column of single words.
 */
function CatalogAppRow({
  catalogBaseUrl,
  app,
  standing,
  onHomeScreen,
  catalogAppChanges,
  askToAddApp,
  askToRemoveApp,
}: CatalogAppRowProps): JSX.Element {
  const rowRef = useRef<HTMLLIElement>(null)
  const entryKey = entryKeyOf({ catalogBaseUrl, app })
  const { focusRequest, forgetFocusRequest, forgetFocusRequestFor, isChanging } = catalogAppChanges
  const settled = !isChanging && standing.status !== 'pending' && !standing.isFetching
  const requestedAction = focusRequest.pipe(
    Option.filter((request) => request.entryKey === entryKey && settled),
    Option.map(({ action }) => action),
    Option.getOrNull
  )
  useEffect(() => {
    if (requestedAction === null) return
    const row = rowRef.current
    const target =
      row?.querySelector<HTMLElement>(`button[data-action="${requestedAction}"]`) ??
      row?.querySelector<HTMLElement>('button') ??
      row?.querySelector<HTMLElement>('a')
    target?.focus()
    forgetFocusRequest()
  }, [requestedAction, forgetFocusRequest])
  useEffect(
    () => () => {
      forgetFocusRequestFor(entryKey)
    },
    [entryKey, forgetFocusRequestFor]
  )
  return (
    <li ref={rowRef} className={styles['catalog-browser__app']}>
      <CatalogAppIcon
        iconUrl={Option.some(app.iconUrl)}
        className={styles['catalog-browser__icon']}
      />
      <div className={styles['catalog-browser__app-text']}>
        <span className={styles['catalog-browser__app-name']}>
          {Option.fromNullable(app.helpUrl).pipe(
            Option.map((helpUrl) => (
              <a
                key="help"
                className={styles['catalog-browser__help-link']}
                href={helpUrl}
                target="_blank"
                rel="noreferrer"
              >
                {app.name}
              </a>
            )),
            Option.getOrElse(() => app.name)
          )}
        </span>
        <span className={styles['catalog-browser__description']}>{app.descriptionShort}</span>
        <span className={styles['catalog-browser__publisher']}>{app.publisher.name}</span>
        <CatalogAppNote
          entryKey={entryKey}
          standing={standing}
          onHomeScreen={onHomeScreen}
          catalogAppChanges={catalogAppChanges}
        />
      </div>
      <div className={styles['catalog-browser__app-actions']}>
        <CatalogAppActions
          entryKey={entryKey}
          app={app}
          catalogBaseUrl={catalogBaseUrl}
          standing={standing}
          onHomeScreen={onHomeScreen}
          catalogAppChanges={catalogAppChanges}
          askToAddApp={askToAddApp}
          askToRemoveApp={askToRemoveApp}
        />
      </div>
    </li>
  )
}

/** Props for {@link FoundApps}. */
interface FoundAppsProps {
  readonly catalogBaseUrl: URL
  /** The apps of one catalog the search found, in the catalog's order. */
  readonly apps: AppCatalog.Catalog
  readonly query: string
  /** Whether the home screen shows an entry's app, once the home screen is read. */
  readonly onHomeScreenOf: (entry: CatalogEntry) => Option.Option<boolean>
  readonly catalogAppChanges: CatalogAppChanges
  readonly askToAddApp: (change: CatalogAppChange) => void
  readonly askToRemoveApp: (change: CatalogAppChange) => void
}

/**
 * The apps found in one catalog, the first {@link MOST_APPS_SHOWN_PER_CATALOG}
 * of them, each read for where it stands with the server, or why there are
 * none.
 */
function FoundApps({
  catalogBaseUrl,
  apps,
  query,
  onHomeScreenOf,
  catalogAppChanges,
  askToAddApp,
  askToRemoveApp,
}: FoundAppsProps): JSX.Element {
  const shownEntriesWithStandings = useCatalogAppStandings(
    Array.map(Array.take(apps, MOST_APPS_SHOWN_PER_CATALOG), (app) => ({ catalogBaseUrl, app }))
  )
  if (!Array.isNonEmptyReadonlyArray(apps)) {
    return (
      <p className="text-body-2">
        {String.isEmpty(String.trim(query))
          ? 'This catalog lists no apps.'
          : 'No apps match your search.'}
      </p>
    )
  }
  return (
    <>
      {apps.length > MOST_APPS_SHOWN_PER_CATALOG ? (
        <p className="text-body-3">
          Showing the first {MOST_APPS_SHOWN_PER_CATALOG} of {apps.length}; search to find the rest.
        </p>
      ) : null}
      <ul className={styles['catalog-browser__apps']}>
        {shownEntriesWithStandings.map(([entry, standing]) => (
          <CatalogAppRow
            key={entry.app.id}
            catalogBaseUrl={catalogBaseUrl}
            app={entry.app}
            standing={standing}
            onHomeScreen={onHomeScreenOf(entry)}
            catalogAppChanges={catalogAppChanges}
            askToAddApp={askToAddApp}
            askToRemoveApp={askToRemoveApp}
          />
        ))}
      </ul>
    </>
  )
}

/** Props for {@link CatalogNotice}. */
interface CatalogNoticeProps {
  readonly message: string
  /** Whether the catalogs are being read again, which Try again waits on. */
  readonly isReading: boolean
  readonly readAgain: () => void
}

/** Why a catalog's current list is not shown, over a button to read the catalogs again. */
const CatalogNotice = ({ message, isReading, readAgain }: CatalogNoticeProps): JSX.Element => (
  <div className={styles['catalog-browser__notice']} role="status">
    <p className={styles['catalog-browser__notice-message']}>{message}</p>
    <button type="button" className="button-2 outline" disabled={isReading} onClick={readAgain}>
      {isReading ? 'Trying again…' : 'Try again'}
    </button>
  </div>
)

/** Props for {@link CatalogSection}. */
interface CatalogSectionProps {
  readonly catalogReading: CatalogReading
  readonly query: string
  /** Whether the section names its catalog, as it does when the page shows more than one. */
  readonly namesCatalog: boolean
  readonly isReading: boolean
  readonly readAgain: () => void
  readonly onHomeScreenOf: (entry: CatalogEntry) => Option.Option<boolean>
  readonly catalogAppChanges: CatalogAppChanges
  readonly askToAddApp: (change: CatalogAppChange) => void
  readonly askToRemoveApp: (change: CatalogAppChange) => void
}

/**
 * One catalog's part of the page: where its list comes from, said plainly,
 * over the apps of it the search finds.
 */
function CatalogSection({
  catalogReading,
  query,
  namesCatalog,
  isReading,
  readAgain,
  onHomeScreenOf,
  catalogAppChanges,
  askToAddApp,
  askToRemoveApp,
}: CatalogSectionProps): JSX.Element {
  const foundAppsOf = (apps: AppCatalog.Catalog): JSX.Element => (
    <FoundApps
      catalogBaseUrl={catalogReading.baseUrl}
      apps={search(apps, query)}
      query={query}
      onHomeScreenOf={onHomeScreenOf}
      catalogAppChanges={catalogAppChanges}
      askToAddApp={askToAddApp}
      askToRemoveApp={askToRemoveApp}
    />
  )
  const catalogName = catalogNameOf(catalogReading.baseUrl)
  return (
    <section className={styles['catalog-browser__catalog']} aria-label={catalogName}>
      {namesCatalog ? (
        <h2 className={styles['catalog-browser__catalog-name']}>{catalogName}</h2>
      ) : null}
      {Match.value(catalogReading).pipe(
        Match.tag('Live', ({ apps }) => (
          <>
            <p className="text-body-3">The current list from {catalogName}.</p>
            {foundAppsOf(apps)}
          </>
        )),
        Match.tag('Bundled', ({ apps }) => (
          <>
            <CatalogNotice
              message={`Couldn’t get the current list from ${catalogName}, so this is the list that came with this version of the launcher.`}
              isReading={isReading}
              readAgain={readAgain}
            />
            {foundAppsOf(apps)}
          </>
        )),
        Match.tag('Unreadable', () => (
          <CatalogNotice
            message={`Couldn’t get the list of apps from ${catalogName}.`}
            isReading={isReading}
            readAgain={readAgain}
          />
        )),
        Match.exhaustive
      )}
    </section>
  )
}

/** Props for {@link CatalogBrowser}. */
interface CatalogBrowserProps {
  /** Each catalog the launcher reads, in the order it lists them. */
  readonly catalogReadings: readonly CatalogReading[]
  /** Whether the catalogs are being read again. */
  readonly isReading: boolean
  /** Reads every catalog again. */
  readonly readAgain: () => void
}

/**
 * The search field over each catalog's apps that the search finds, each
 * with Add or Remove; no search field when no catalog has apps to search.
 * Adding and removing each ask first.
 */
function CatalogBrowser({
  catalogReadings,
  isReading,
  readAgain,
}: CatalogBrowserProps): JSX.Element {
  const [query, setQuery] = useState('')
  const catalogAppChanges = useCatalogAppChanges()
  const { data: storedHomeScreen } = useQuery(homeScreenQueryOptions(useRunAuthed()))
  // Not known while the home screen is read, or when this build can't read it.
  const onHomeScreenOf = (entry: CatalogEntry): Option.Option<boolean> =>
    Option.fromNullable(storedHomeScreen).pipe(
      Option.flatMap(
        Option.match({
          onNone: () => Option.some(HomeScreen.make([])),
          onSome: ({ text }) =>
            HomeScreenText.$is('Readable')(text) ? Option.some(text.homeScreen) : Option.none(),
        })
      ),
      Option.map((homeScreen) => HomeScreen.showsCatalogApp(homeScreen, homeScreenEntryOf(entry)))
    )
  const [changeToConfirmAdding, setChangeToConfirmAdding] = useState(
    Option.none<CatalogAppChange>()
  )
  const [changeToConfirmRemoving, setChangeToConfirmRemoving] = useState(
    Option.none<CatalogAppChange>()
  )
  const hasAppsToSearch = !Array.every(catalogReadings, CatalogReading.$is('Unreadable'))
  const askToAddApp = (change: CatalogAppChange): void => {
    setChangeToConfirmAdding(Option.some(change))
  }
  const askToRemoveApp = (change: CatalogAppChange): void => {
    setChangeToConfirmRemoving(Option.some(change))
  }
  return (
    <div className={styles['catalog-browser']}>
      <p className="text-body-3">
        Apps that can work with your server. Catalogs are lists of apps, published by other people
        or by your server itself. Adding an app here lets it sign in to your server and puts it on
        your home screen.
      </p>
      <HomeScreenSaveNotice saveFailure={catalogAppChanges.homeScreenSaveFailure} />
      <HomeScreenFollowUpNote followUp={catalogAppChanges.homeScreenFollowUp} />
      {hasAppsToSearch ? (
        <search>
          <TextField
            label="Search apps"
            type="search"
            value={query}
            onChange={(nextQuery) => {
              catalogAppChanges.forgetFocusRequest()
              setQuery(nextQuery)
            }}
          />
        </search>
      ) : null}
      {catalogReadings.map((catalogReading) => (
        <CatalogSection
          key={catalogReading.baseUrl.href}
          catalogReading={catalogReading}
          query={query}
          namesCatalog={catalogReadings.length > 1}
          isReading={isReading}
          readAgain={readAgain}
          onHomeScreenOf={onHomeScreenOf}
          catalogAppChanges={catalogAppChanges}
          askToAddApp={askToAddApp}
          askToRemoveApp={askToRemoveApp}
        />
      ))}
      <AddAppDialog
        changeToConfirm={changeToConfirmAdding}
        confirmAdding={(change) => {
          catalogAppChanges.addApp(change)
          setChangeToConfirmAdding(Option.none())
        }}
        cancelAdding={() => {
          setChangeToConfirmAdding(Option.none())
        }}
      />
      <ConfirmDialog
        open={Option.isSome(changeToConfirmRemoving)}
        title={changeToConfirmRemoving.pipe(
          Option.map(({ app }) => `Remove ${app.name}?`),
          Option.getOrElse(() => '')
        )}
        confirmLabel="Remove"
        destructive
        // The dialog closes as Remove is pressed, and no Remove opens it while a change is in flight.
        pending={false}
        onConfirm={() => {
          if (Option.isSome(changeToConfirmRemoving)) {
            catalogAppChanges.removeApp(changeToConfirmRemoving.value)
          }
          setChangeToConfirmRemoving(Option.none())
        }}
        onCancel={() => {
          setChangeToConfirmRemoving(Option.none())
        }}
      >
        {changeToConfirmRemoving.pipe(
          Option.map(
            ({ app }) =>
              `${app.name} will be signed out everywhere and its access removed; it can’t sign in until you add it again. Health records it saved stay on your server.`
          ),
          Option.getOrNull
        )}
      </ConfirmDialog>
    </div>
  )
}

export { CatalogBrowser, MOST_APPS_SHOWN_PER_CATALOG }
