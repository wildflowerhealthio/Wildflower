import type { Array, Option } from 'effect'

import type * as SearchParameter from './search-parameter.ts'

/**
 * One search of one resource type, read from a query string or a form:
 * every filter must pass, the matches are sorted, and one page is answered.
 *
 * @packageDocumentation
 */

/** One search parameter with the values the query gave it: a resource passes if any value matches. */
interface Filter {
  readonly parameter: SearchParameter.Type
  /** The comma-separated alternatives, unescaped. */
  readonly anyOf: Array.NonEmptyReadonlyArray<string>
}

/** One `_sort` key: a parameter and a direction (`-date` is descending). */
interface SortKey {
  readonly parameter: SearchParameter.Type
  readonly direction: 'ascending' | 'descending'
}

interface SearchQuery {
  readonly resourceType: string
  /** Every filter must pass. The same parameter given twice is two filters. */
  readonly filters: readonly Filter[]
  /** In priority order. Ties, and an unsorted search, fall back to id order so pages are stable. */
  readonly sortKeys: readonly SortKey[]
  /** `_count`: the most matches a page carries, or `None` for every match on one page. */
  readonly pageSize: Option.Option<number>
  /** `_cursor`: how many matches the earlier pages carried. */
  readonly pageOffset: number
}

export type { Filter, SortKey, SearchQuery as Type }
