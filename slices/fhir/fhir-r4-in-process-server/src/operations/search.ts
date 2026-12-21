import type { Either, Option } from 'effect'

import type * as Refusal from '../entities/refusal.ts'
import type * as ResourceStore from '../entities/resource-store.ts'
import type * as SearchQuery from '../entities/search-query.ts'
import type * as StoredResource from '../entities/stored-resource.ts'

/**
 * Answering a search: reading the query, finding and ordering its matches,
 * and cutting the page asked for.
 *
 * @packageDocumentation
 */

/** One page of a search's matches, and where the next page starts if there is one. */
interface SearchPage {
  readonly matches: readonly StoredResource.Type[]
  readonly nextPageOffset: Option.Option<number>
}

/**
 * The search `parameters` ask of `resourceType`: `_count`, `_cursor` and
 * `_sort` read as the page and the order, every other name as a filter.
 * Refused on a name the type's table lacks.
 */
declare const searchQueryOf: (
  resourceType: string,
  parameters: URLSearchParams
) => Either.Either<SearchQuery.Type, Refusal.Type>

/** The page of `store` that `query` asks for. */
declare const search: (
  store: ResourceStore.Type,
  query: SearchQuery.Type
) => Either.Either<SearchPage, Refusal.Type>

/**
 * `page` as the `searchset` Bundle answered: one `match` entry per resource
 * with its `fullUrl`, and a `next` link (the same search at the next
 * `_cursor`, absolute under `baseUrl`) when another page follows.
 */
declare const searchsetOf: (baseUrl: URL, query: SearchQuery.Type, page: SearchPage) => unknown

export { search, type SearchPage, searchQueryOf, searchsetOf }
