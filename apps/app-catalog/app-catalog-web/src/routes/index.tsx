import { createFileRoute, useRouter } from '@tanstack/react-router'
import {
  AppCatalog,
  filter,
  publishersOf,
  search,
  tagsOf,
} from '@wildflowerhealthio/app-catalog-core-js'
import { CATALOG_JSON_PATH } from '@wildflowerhealthio/app-catalog-core-js/location'
import { PageBodyError, PageLoading } from '@wildflowerhealthio/react-tundraish'
import { Array, Schema } from 'effect'
import type { JSX } from 'react'

import { useCatalog } from '../catalog-query.ts'
import { CatalogList } from './-catalog-list.tsx'
import { SearchControls } from './-search-controls.tsx'

/**
 * What the catalog list is narrowed by, kept in the URL so a narrowed list
 * is a link to share. An absent key selects nothing.
 */
const CatalogSearch = Schema.Struct({
  /** The words typed into the search field. */
  q: Schema.optional(Schema.String),
  /** The selected tags, every one of which an app must carry. */
  tag: Schema.optional(Schema.Array(AppCatalog.Tag)),
  /** The ids of the selected publishers, one of which an app must come from. */
  publisher: Schema.optional(Schema.Array(Schema.UUID)),
})

/**
 * `values` with `value` added, or taken out if it is there already;
 * `undefined` when that leaves none, which drops the key from the URL.
 */
const toggledIn = <A,>(values: readonly A[], value: A): readonly A[] | undefined => {
  const toggled = Array.contains(values, value)
    ? Array.filter(values, (other) => other !== value)
    : Array.append(values, value)
  return Array.isEmptyReadonlyArray(toggled) ? undefined : toggled
}

/** The catalog's apps under the search field and filter chips, narrowed by the URL's search. */
function SearchableCatalog({ catalog }: { readonly catalog: AppCatalog.Catalog }): JSX.Element {
  const { q: query = '', tag: tags = [], publisher: publisherIds = [] } = Route.useSearch()
  const navigate = Route.useNavigate()
  const selectedFilters = { tags, publisherIds }
  return (
    <>
      <SearchControls
        query={query}
        tagCounts={tagsOf(catalog)}
        publisherCounts={publishersOf(catalog)}
        selectedFilters={selectedFilters}
        changeQuery={(typedQuery) => {
          void navigate({
            search: (previous) => ({ ...previous, q: typedQuery === '' ? undefined : typedQuery }),
            replace: true,
          })
        }}
        toggleTag={(tag) => {
          void navigate({ search: (previous) => ({ ...previous, tag: toggledIn(tags, tag) }) })
        }}
        togglePublisher={(publisherId) => {
          void navigate({
            search: (previous) => ({
              ...previous,
              publisher: toggledIn(publisherIds, publisherId),
            }),
          })
        }}
      />
      <CatalogList
        apps={filter(search(catalog, query), selectedFilters)}
        clearSearchAndFilters={() => {
          void navigate({ search: {} })
        }}
      />
    </>
  )
}

/**
 * The catalog once it has loaded, searchable; until then, that it is
 * loading, or why it could not be loaded.
 */
function CatalogRead(): JSX.Element {
  const catalogQuery = useCatalog()
  if (catalogQuery.isPending) return <PageLoading message="Loading the catalog…" />
  if (catalogQuery.isError) {
    return (
      <PageBodyError
        title="The catalog could not be loaded"
        error={catalogQuery.error}
        retry={() => {
          void catalogQuery.refetch()
        }}
      />
    )
  }
  return <SearchableCatalog catalog={catalogQuery.data} />
}

/** The catalog's home: every app in the catalog, found by searching or filtering. */
function CatalogHome(): JSX.Element {
  const { basepath } = useRouter()
  return (
    <>
      <title>Wildflower App Catalog</title>
      <p>
        The SMART on FHIR apps worth trying with a Wildflower server, also published as a HALO App
        Catalog: <a href={`${basepath}${CATALOG_JSON_PATH}`}>{CATALOG_JSON_PATH}</a>.
      </p>
      <CatalogRead />
    </>
  )
}

/**
 * `/`, the catalog list: `?q=` the words searched for, `?tag=` the selected
 * tags and `?publisher=` the selected publishers' ids.
 */
const Route = createFileRoute('/')({
  validateSearch: Schema.standardSchemaV1(CatalogSearch),
  component: CatalogHome,
})

export { Route }
