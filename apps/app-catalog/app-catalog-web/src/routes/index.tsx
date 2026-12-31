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
import { Array, pipe, Schema } from 'effect'
import type { JSX } from 'react'

import { type IsAppSetUp, useIsAppSetUp } from '../set-up-apps/set-up-apps.ts'
import { CatalogList } from './-catalog-list.tsx'
import { CatalogRead } from './-catalog-read.tsx'
import { PageTitle } from './-page-title.tsx'
import { SearchControls } from './-search-controls.tsx'
import { ServerApps } from './-server-apps.tsx'
import { ServerLine } from './-server-line.tsx'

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

/** Props for {@link SearchableCatalog}. */
interface SearchableCatalogProps {
  readonly catalog: AppCatalog.Catalog
  readonly isAppSetUp: IsAppSetUp
}

/** The catalog's apps under the search field and filter chips, narrowed by the URL's search. */
function SearchableCatalog({ catalog, isAppSetUp }: SearchableCatalogProps): JSX.Element {
  const { q: query = '', tag: tags = [], publisher: selectedPublisherIds = [] } = Route.useSearch()
  const navigate = Route.useNavigate()
  const publisherCounts = publishersOf(catalog)
  // A publisher no app comes from has no chip to clear it with, so it is not applied.
  const publisherIds = Array.filter(selectedPublisherIds, (publisherId) =>
    Array.some(publisherCounts, ({ publisher }) => publisher.id === publisherId)
  )
  const selectedFilters = { tags, publisherIds }
  /** Change the search in place, so the page stays where the reader left it. */
  const changeSearchInPlace = (
    changed: Partial<ReturnType<typeof Route.useSearch>>,
    { replace = false }: { readonly replace?: boolean } = {}
  ): void => {
    void navigate({
      search: (previous) => ({ ...previous, ...changed }),
      replace,
      resetScroll: false,
    })
  }
  return (
    <>
      <SearchControls
        query={query}
        tagCounts={offeredTagCountsOf(catalog, tags)}
        publisherCounts={publisherCounts}
        selectedFilters={selectedFilters}
        changeQuery={(typedQuery) => {
          changeSearchInPlace({ q: typedQuery === '' ? undefined : typedQuery }, { replace: true })
        }}
        toggleTag={(tag) => {
          changeSearchInPlace({ tag: toggledIn(tags, tag) })
        }}
        togglePublisher={(publisherId) => {
          changeSearchInPlace({ publisher: toggledIn(publisherIds, publisherId) })
        }}
      />
      <CatalogList
        apps={filter(search(catalog, query), selectedFilters)}
        isAppSetUp={isAppSetUp}
        clearSearchAndFilters={() => {
          // From the top, since the whole list is back.
          void navigate({ search: {} })
        }}
      />
    </>
  )
}

/** The catalog's home: every app in the catalog, found by searching or filtering. */
function CatalogHome(): JSX.Element {
  const { basepath } = useRouter()
  const isAppSetUp = useIsAppSetUp()
  return (
    <>
      <title>Wildflower App Catalog</title>
      <PageTitle>Wildflower App Catalog</PageTitle>
      <p>
        The SMART on FHIR apps worth trying with a Wildflower server, also published as a HALO App
        Catalog: <a href={`${basepath}${CATALOG_JSON_PATH}`}>{CATALOG_JSON_PATH}</a>.
      </p>
      <ServerLine />
      <ServerApps isAppSetUp={isAppSetUp} />
      <CatalogRead>
        {(catalog) => <SearchableCatalog catalog={catalog} isAppSetUp={isAppSetUp} />}
      </CatalogRead>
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
