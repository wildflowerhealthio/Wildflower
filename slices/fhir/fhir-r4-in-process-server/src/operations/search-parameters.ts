import type { Option } from 'effect'

import type * as SearchParameter from '../entities/search-parameter.ts'

/**
 * Which search parameters each resource type has: the one table an app's
 * adoption adds a row to.
 *
 * @packageDocumentation
 */

/** The parameters every type has: `_id` and `_lastUpdated`. */
declare const OF_EVERY_TYPE: readonly SearchParameter.Type[]

/**
 * Each type's own parameters, sorted by type. The first rows are what the
 * apps search and sort by today: `patient` and `subject`, `identifier`,
 * `name`, `family`, `birthdate`, `code`, `category`, `date`, `authoredon`
 * and `authored`, `status`, `based-on`, `part-of`, `topic` and
 * `instantiates-canonical`, each on the types that have it.
 */
declare const BY_RESOURCE_TYPE: Readonly<Record<string, readonly SearchParameter.Type[]>>

/** The parameter `resourceType` is searched by as `name`, if it has one. */
declare const searchParameterNamed: (
  resourceType: string,
  name: string
) => Option.Option<SearchParameter.Type>

export { BY_RESOURCE_TYPE, OF_EVERY_TYPE, searchParameterNamed }
