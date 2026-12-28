import { type AppCatalog, search } from '@wildflowerhealthio/app-catalog-core-js'
import type { CatalogReading } from '@wildflowerhealthio/apps-core-js'
import {
  ItemList,
  PartialBanner,
  TextField,
  type ItemListItem,
} from '@wildflowerhealthio/react-tundraish'
import { Array, Match, String } from 'effect'
import { type JSX, useState } from 'react'

import styles from './-catalog-browser.module.css'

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
    leading: <img className={styles['catalog-browser__icon']} src={app.iconUrl} alt="" />,
  }
  return app.helpUrl === undefined ? row : { ...row, href: app.helpUrl, external: true }
}

/** Props for {@link FoundApps}. */
interface FoundAppsProps {
  /** The apps of one catalog the search found, in the catalog's order. */
  readonly apps: AppCatalog.Catalog
  readonly query: string
}

/** The apps found in one catalog, or why there are none. */
function FoundApps({ apps, query }: FoundAppsProps): JSX.Element {
  if (Array.isNonEmptyReadonlyArray(apps)) {
    return <ItemList items={apps.map(catalogAppItemOf)} maxLines={null} />
  }
  return (
    <p className="text-body-2">
      {String.isEmpty(String.trim(query))
        ? 'This catalog lists no apps.'
        : 'No apps match your search.'}
    </p>
  )
}

/** Props for {@link CatalogSection}. */
interface CatalogSectionProps {
  readonly catalogReading: CatalogReading
  readonly query: string
  /** Whether the section names its catalog, as it does when the page shows more than one. */
  readonly namesCatalog: boolean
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
  readAgain,
}: CatalogSectionProps): JSX.Element {
  const { host } = catalogReading.baseUrl
  const tryAgain = { label: 'Try again', onClick: readAgain }
  return (
    <section className={styles['catalog-browser__catalog']} aria-label={host}>
      {namesCatalog ? <h2 className={styles['catalog-browser__catalog-name']}>{host}</h2> : null}
      {Match.value(catalogReading).pipe(
        Match.tag('Live', ({ apps }) => (
          <>
            <p className="text-body-3">Listed now by {host}.</p>
            <FoundApps apps={search(apps, query)} query={query} />
          </>
        )),
        Match.tag('Bundled', ({ apps }) => (
          <>
            <PartialBanner action={tryAgain}>
              {host} couldn’t be reached, so this is the list that came with this version of the
              launcher.
            </PartialBanner>
            <FoundApps apps={search(apps, query)} query={query} />
          </>
        )),
        Match.tag('Unreadable', () => (
          <PartialBanner action={tryAgain}>{host} couldn’t be reached.</PartialBanner>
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
  /** Reads every catalog again. */
  readonly readAgain: () => void
}

/** The search field over each catalog's apps that the search finds. */
function CatalogBrowser({ catalogReadings, readAgain }: CatalogBrowserProps): JSX.Element {
  const [query, setQuery] = useState('')
  return (
    <div className={styles['catalog-browser']}>
      <p className="text-body-3">Apps that can work with your server, as app catalogs list them.</p>
      <search>
        <TextField label="Search apps" type="search" value={query} onChange={setQuery} />
      </search>
      {catalogReadings.map((catalogReading) => (
        <CatalogSection
          key={catalogReading.baseUrl.href}
          catalogReading={catalogReading}
          query={query}
          namesCatalog={catalogReadings.length > 1}
          readAgain={readAgain}
        />
      ))}
    </div>
  )
}

export { CatalogBrowser }
