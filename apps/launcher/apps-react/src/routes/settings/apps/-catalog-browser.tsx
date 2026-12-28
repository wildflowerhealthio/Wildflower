import { type AppCatalog, search } from '@wildflowerhealthio/app-catalog-core-js'
import { CatalogReading } from '@wildflowerhealthio/apps-core-js'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ItemList, TextField, type ItemListItem } from '@wildflowerhealthio/react-tundraish'
import { Array, Match, String } from 'effect'
import { type JSX, useState } from 'react'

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
 * An app's icon, loaded from the host the catalog names, which sees the
 * reader's IP address; it is sent no referrer. An icon that does not load as
 * an image leaves a plain square of the same size, not the browser's broken
 * image.
 */
function CatalogAppIcon({ iconUrl }: { readonly iconUrl: string }): JSX.Element {
  const [loadFailed, setLoadFailed] = useState(false)
  if (loadFailed) {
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
        setLoadFailed(true)
      }}
    />
  )
}

/**
 * One app of a catalog as a row: its icon, name, short description and
 * publisher, its name linking to the app's help page when it has one. The
 * row's `actions` slot, beside the link, is where adding the app goes.
 */
const catalogAppItemOf = (app: AppCatalog.App): ItemListItem => {
  const row = {
    id: app.id,
    title: app.name,
    subtitle: (
      <>
        <span className={styles['catalog-browser__description']}>{app.descriptionShort}</span>
        <span className={styles['catalog-browser__publisher']}>{app.publisher.name}</span>
      </>
    ),
    leading: <CatalogAppIcon iconUrl={app.iconUrl} />,
  }
  return app.helpUrl === undefined ? row : { ...row, href: app.helpUrl, external: true }
}

/** Props for {@link FoundApps}. */
interface FoundAppsProps {
  /** The apps of one catalog the search found, in the catalog's order. */
  readonly apps: AppCatalog.Catalog
  readonly query: string
}

/**
 * The apps found in one catalog, the first {@link MOST_APPS_SHOWN_PER_CATALOG}
 * of them, or why there are none.
 */
function FoundApps({ apps, query }: FoundAppsProps): JSX.Element {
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
      <ItemList
        items={Array.take(apps, MOST_APPS_SHOWN_PER_CATALOG).map(catalogAppItemOf)}
        maxLines={null}
      />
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
}: CatalogSectionProps): JSX.Element {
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
            <FoundApps apps={search(apps, query)} query={query} />
          </>
        )),
        Match.tag('Bundled', ({ apps }) => (
          <>
            <CatalogNotice
              message={`Couldn’t get the current list from ${catalogName}, so this is the list that came with this version of the launcher.`}
              isReading={isReading}
              readAgain={readAgain}
            />
            <FoundApps apps={search(apps, query)} query={query} />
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
 * The search field over each catalog's apps that the search finds; no search
 * field when no catalog has apps to search.
 */
function CatalogBrowser({
  catalogReadings,
  isReading,
  readAgain,
}: CatalogBrowserProps): JSX.Element {
  const [query, setQuery] = useState('')
  const hasAppsToSearch = !Array.every(catalogReadings, CatalogReading.$is('Unreadable'))
  return (
    <div className={styles['catalog-browser']}>
      <p className="text-body-3">
        Apps that can work with your server. Catalogs are lists of apps that other people publish.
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
        />
      ))}
    </div>
  )
}

export { CatalogBrowser, MOST_APPS_SHOWN_PER_CATALOG }
