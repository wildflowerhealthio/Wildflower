import { createFileRoute, useRouter } from '@tanstack/react-router'
import {
  AppCatalog,
  filter,
  publishersOf,
  search,
  type TagCount,
  tagsOf,
} from '@wildflowerhealthio/app-catalog-core-js'
import { CATALOG_JSON_PATH } from '@wildflowerhealthio/app-catalog-core-js/location'
import { PageLoading } from '@wildflowerhealthio/react-tundraish'
import { Array, pipe, Schema } from 'effect'
import type { JSX } from 'react'

import { useCatalog } from '../catalog-query.ts'
import { CatalogList } from './-catalog-list.tsx'
import { CatalogReadError } from './-catalog-read-error.tsx'
import { SearchControls } from './-search-controls.tsx'

/**
 * `?q=` as text. The router reads a value that looks like a number or a
 * boolean (`?q=2024`, `?q=true`) as one, so those are taken back as text.
 */
const QueryParam = Schema.transform(
  Schema.Union(Schema.String, Schema.Number, Schema.Boolean),
  Schema.String,
  { strict: true, decode: (value) => String(value), encode: (text) => text }
)

/**
 * A param holding one value or several (`?tag=fitness`, a repeated key, or
 * the JSON array the router writes), as those of its values `member`
 * decodes. The others are dropped, so a mistyped or stale link still opens.
 */
const listParamOf = <A, I>(member: Schema.Schema<A, I>): Schema.Schema<readonly A[], unknown> =>
  Schema.transform(Schema.Unknown, Schema.Array(Schema.typeSchema(member)), {
    strict: true,
    decode: (param) =>
      Array.filterMap(Array.ensure(param), (value) => Schema.decodeUnknownOption(member)(value)),
    encode: (values) => values,
  })

/**
 * What the catalog list is narrowed by, kept in the URL so a narrowed list
 * is a link to share. An absent key selects nothing.
 */
const CatalogSearch = Schema.Struct({
  /** The words typed into the search field. */
  q: Schema.optional(QueryParam),
  /** The selected tags, every one of which an app must carry. */
  tag: Schema.optional(listParamOf(AppCatalog.Tag)),
  /** The ids of the selected publishers, one of which an app must come from. */
  publisher: Schema.optional(listParamOf(Schema.UUID)),
})

/**
 * The tags to offer as chips: those the catalog's apps carry, then each
 * selected tag no app carries, at no apps, so its chip can clear it.
 */
const offeredTagCountsOf = (
  catalog: AppCatalog.Catalog,
  selectedTags: readonly AppCatalog.Tag[]
): readonly TagCount[] => {
  const tagCounts = tagsOf(catalog)
  return Array.appendAll(
    tagCounts,
    pipe(
      selectedTags,
      Array.filter((selectedTag) => !Array.some(tagCounts, ({ tag }) => tag === selectedTag)),
      Array.map((tag) => ({ tag, appCount: 0 }))
    )
  )
}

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
  const { q: query = '', tag: tags = [], publisher: selectedPublisherIds = [] } = Route.useSearch()
  const navigate = Route.useNavigate()
  const publisherCounts = publishersOf(catalog)
  // A publisher no app comes from has no chip to clear it with, so it is not applied.
  const publisherIds = Array.filter(selectedPublisherIds, (publisherId) =>
    Array.some(publisherCounts, ({ publisher }) => publisher.id === publisherId)
  )
  const selectedFilters = { tags, publisherIds }
  return (
    <>
      <SearchControls
        query={query}
        tagCounts={offeredTagCountsOf(catalog, tags)}
        publisherCounts={publisherCounts}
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
 * loading, or why it could not be read.
 */
function CatalogRead(): JSX.Element {
  const catalogQuery = useCatalog()
  if (catalogQuery.isPending) return <PageLoading message="Loading the catalog…" />
  if (catalogQuery.isError) {
    return (
      <CatalogReadError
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
