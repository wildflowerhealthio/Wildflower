import type { Either } from 'effect'

import type * as Refusal from '../entities/refusal.ts'
import type * as SearchQuery from '../entities/search-query.ts'
import type * as StoredResource from '../entities/stored-resource.ts'

/**
 * How each kind of search parameter compares a query's value with a
 * resource's, as HFS answers the same search.
 *
 * @packageDocumentation
 */

/**
 * Whether `resource` passes `filter`: any of the filter's values matches any
 * value its parameter reads, by the parameter's kind. Refused when a value
 * is not one the kind can read (a date that is no date).
 */
declare const matchesFilter: (
  filter: SearchQuery.Filter,
  resource: StoredResource.Type
) => Either.Either<boolean, Refusal.Type>

export { matchesFilter }
