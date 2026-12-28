import type { UseQueryResult } from '@tanstack/react-query'
import { type AppCatalog, search } from '@wildflowerhealthio/app-catalog-core-js'
import { CatalogAppStanding, CatalogReading } from '@wildflowerhealthio/apps-core-js'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ConfirmDialog, TextField } from '@wildflowerhealthio/react-tundraish'
import { Array, Match, Option, Predicate, String } from 'effect'
import { type JSX, useEffect, useRef, useState } from 'react'

import {
  type CatalogAppChanges,
  useCatalogAppChanges,
  useCatalogAppStandings,
} from './-catalog-app-changes.ts'
import { CatalogAppNote, catalogAppNoteOf } from './-catalog-app-notes.ts'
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

/**
 * Whether a row offers Add: for an app not added, and for one on the server
 * outside the catalog, which adding ties to its entry.
 */
const offersAdd = Predicate.or(
  CatalogAppStanding.$is('NotAdded'),
  CatalogAppStanding.$is('AddedOutsideCatalog')
)

/** Whether a row offers Remove: for an app on the server, from the catalog or outside it. */
const offersRemove = Predicate.or(
  CatalogAppStanding.$is('Added'),
  CatalogAppStanding.$is('AddedOutsideCatalog')
)

/** Props for {@link CatalogAppActions}. */
interface CatalogAppActionsProps {
  readonly app: AppCatalog.App
  readonly standing: UseQueryResult<CatalogAppStanding>
  readonly catalogAppChanges: CatalogAppChanges
  /** Asks the Owner to confirm removing `app`. */
  readonly askToRemoveApp: (app: AppCatalog.App) => void
}

/**
 * What a row offers for its app, by where it stands: Add for an app not
 * added, or added outside the catalog; Remove for an added one; nothing for
 * an app the launcher can't add. Every button waits while any add or remove
 * is in flight.
 */
function CatalogAppActions({
  app,
  standing,
  catalogAppChanges: { addApp, isChanging, appIdBeingAdded, appIdBeingRemoved },
  askToRemoveApp,
}: CatalogAppActionsProps): JSX.Element {
  const addButton = (
    <button
      type="button"
      className="button-3 outline"
      data-action="add"
      disabled={isChanging}
      onClick={() => {
        addApp(app)
      }}
    >
      {Option.contains(appIdBeingAdded, app.id) ? 'Adding…' : 'Add'}
    </button>
  )
  const removeButton = (
    <button
      type="button"
      className="button-3 outline accent-red"
      data-action="remove"
      disabled={isChanging}
      onClick={() => {
        askToRemoveApp(app)
      }}
    >
      {Option.contains(appIdBeingRemoved, app.id) ? 'Removing…' : 'Remove'}
    </button>
  )
  return Match.value(standing).pipe(
    Match.when({ status: 'pending' }, () => (
      <span className={styles['catalog-browser__checking']}>Checking…</span>
    )),
    Match.when({ status: 'error' }, ({ refetch, isFetching }) => (
      <button
        type="button"
        className="button-3 outline"
        disabled={isFetching}
        onClick={() => {
          void refetch()
        }}
      >
        Try again
      </button>
    )),
    Match.when({ status: 'success' }, ({ data: shownStanding }) => (
      <>
        {offersAdd(shownStanding) ? addButton : null}
        {offersRemove(shownStanding) ? removeButton : null}
      </>
    )),
    Match.exhaustive
  )
}

/** A row's note beneath its description: where its app stands, or why its last change failed. */
const CatalogAppNoteLine = ({ note }: { readonly note: CatalogAppNote }): JSX.Element =>
  CatalogAppNote.$match(note, {
    Standing: ({ message }) => <span className={styles['catalog-browser__note']}>{message}</span>,
    ChangeFailed: ({ message, serverSaid }) => (
      <span
        className={cn(styles['catalog-browser__note'], styles['catalog-browser__note--failure'])}
        role="alert"
      >
        {message}
        {serverSaid.pipe(
          Option.map((detail) => (
            <span key="server-said" className={styles['catalog-browser__server-said']}>
              Your server said: {detail}
            </span>
          )),
          Option.getOrNull
        )}
      </span>
    ),
  })

/**
 * An app's icon, loaded from the host the catalog names, which sees the
 * reader's IP address; it is sent no referrer. An icon that does not load as
 * an image leaves a plain square of the same size, not the browser's broken
 * image. The failure is remembered for the URL that failed, so a row whose
 * icon URL changes tries the new one.
 */
function CatalogAppIcon({ iconUrl }: { readonly iconUrl: string }): JSX.Element {
  const [failedIconUrl, setFailedIconUrl] = useState(Option.none<string>())
  if (Option.contains(failedIconUrl, iconUrl)) {
    return (
      <span
        className={cn(styles['catalog-browser__icon'], styles['catalog-browser__icon--missing'])}
      />
    )
  }
  return (
    <img
      className={styles['catalog-browser__icon']}
      src={iconUrl}
      alt=""
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      onError={() => {
        setFailedIconUrl(Option.some(iconUrl))
      }}
    />
  )
}

/** Props for {@link CatalogAppRow}. */
interface CatalogAppRowProps {
  readonly app: AppCatalog.App
  readonly standing: UseQueryResult<CatalogAppStanding>
  readonly catalogAppChanges: CatalogAppChanges
  readonly askToRemoveApp: (app: AppCatalog.App) => void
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
 * disabled meanwhile.
 *
 * The page's own markup rather than `ItemList`: an `ItemList` row truncates
 * its title to one line and keeps its actions beside the text at every
 * width, which leaves a phone's row a column of single words.
 */
function CatalogAppRow({
  app,
  standing,
  catalogAppChanges,
  askToRemoveApp,
}: CatalogAppRowProps): JSX.Element {
  const rowRef = useRef<HTMLLIElement>(null)
  const note = catalogAppNoteOf(standing, catalogAppChanges.failureOf(app.id))
  const { focusRequest, forgetFocusRequest, isChanging } = catalogAppChanges
  const settled = !isChanging && standing.status !== 'pending' && !standing.isFetching
  const requestedAction = focusRequest.pipe(
    Option.filter(({ appId }) => appId === app.id && settled),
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
  return (
    <li ref={rowRef} className={styles['catalog-browser__app']}>
      <CatalogAppIcon iconUrl={app.iconUrl} />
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
        {note.pipe(
          Option.map((shownNote) => <CatalogAppNoteLine key="note" note={shownNote} />),
          Option.getOrNull
        )}
      </div>
      <div className={styles['catalog-browser__app-actions']}>
        <CatalogAppActions
          app={app}
          standing={standing}
          catalogAppChanges={catalogAppChanges}
          askToRemoveApp={askToRemoveApp}
        />
      </div>
    </li>
  )
}

/** Props for {@link FoundApps}. */
interface FoundAppsProps {
  /** The apps of one catalog the search found, in the catalog's order. */
  readonly apps: AppCatalog.Catalog
  readonly query: string
  readonly catalogAppChanges: CatalogAppChanges
  readonly askToRemoveApp: (app: AppCatalog.App) => void
}

/**
 * The apps found in one catalog, the first {@link MOST_APPS_SHOWN_PER_CATALOG}
 * of them, each read for where it stands with the server, or why there are
 * none.
 */
function FoundApps({
  apps,
  query,
  catalogAppChanges,
  askToRemoveApp,
}: FoundAppsProps): JSX.Element {
  const shownAppsWithStandings = useCatalogAppStandings(
    Array.take(apps, MOST_APPS_SHOWN_PER_CATALOG)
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
        {shownAppsWithStandings.map(([app, standing]) => (
          <CatalogAppRow
            key={app.id}
            app={app}
            standing={standing}
            catalogAppChanges={catalogAppChanges}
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
  readonly catalogAppChanges: CatalogAppChanges
  readonly askToRemoveApp: (app: AppCatalog.App) => void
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
  catalogAppChanges,
  askToRemoveApp,
}: CatalogSectionProps): JSX.Element {
  const foundAppsOf = (apps: AppCatalog.Catalog): JSX.Element => (
    <FoundApps
      apps={search(apps, query)}
      query={query}
      catalogAppChanges={catalogAppChanges}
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
 * Removing asks first.
 */
function CatalogBrowser({
  catalogReadings,
  isReading,
  readAgain,
}: CatalogBrowserProps): JSX.Element {
  const [query, setQuery] = useState('')
  const catalogAppChanges = useCatalogAppChanges()
  const [appToRemove, setAppToRemove] = useState(Option.none<AppCatalog.App>())
  const hasAppsToSearch = !Array.every(catalogReadings, CatalogReading.$is('Unreadable'))
  const askToRemoveApp = (app: AppCatalog.App): void => {
    setAppToRemove(Option.some(app))
  }
  return (
    <div className={styles['catalog-browser']}>
      <p className="text-body-3">
        Apps that can work with your server. Catalogs are lists of apps that other people publish.
        Adding an app here lets it sign in to your server, but doesn’t put it on your home screen:
        that’s still set up in Apps.
      </p>
      {hasAppsToSearch ? (
        <search>
          <TextField label="Search apps" type="search" value={query} onChange={setQuery} />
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
          catalogAppChanges={catalogAppChanges}
          askToRemoveApp={askToRemoveApp}
        />
      ))}
      <ConfirmDialog
        open={Option.isSome(appToRemove)}
        title={appToRemove.pipe(
          Option.map(({ name }) => `Remove ${name}?`),
          Option.getOrElse(() => '')
        )}
        confirmLabel="Remove"
        destructive
        pending={catalogAppChanges.isChanging}
        onConfirm={() => {
          if (Option.isSome(appToRemove)) catalogAppChanges.removeApp(appToRemove.value)
          setAppToRemove(Option.none())
        }}
        onCancel={() => {
          setAppToRemove(Option.none())
        }}
      >
        {appToRemove.pipe(
          Option.map(
            ({ name }) =>
              `${name} will be signed out everywhere, and won’t be able to sign in to your server until you add it again. What it saved on your server stays.`
          ),
          Option.getOrNull
        )}
      </ConfirmDialog>
    </div>
  )
}

export { CatalogBrowser, MOST_APPS_SHOWN_PER_CATALOG }
