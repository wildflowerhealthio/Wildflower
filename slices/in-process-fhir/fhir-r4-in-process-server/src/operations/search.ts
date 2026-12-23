import { Array as Arr, DateTime, Either, Match, Option, Order, pipe, Schema } from 'effect'

import { urlUnderBase } from '../entities/fhir-exchange.ts'
import * as Refusal from '../entities/refusal.ts'
import * as ResourceStore from '../entities/resource-store.ts'
import type * as SearchParameter from '../entities/search-parameter.ts'
import * as SearchQuery from '../entities/search-query.ts'
import * as StoredResource from '../entities/stored-resource.ts'
import { matchesFilter } from './matches-filter.ts'
import {
  readCodings,
  readPeriods,
  readReferences,
  readStrings,
  ReferenceValue,
} from './parameter-values.ts'
import { searchParameterNamed } from './search-parameters.ts'

/**
 * Answering a search: reading the query, finding and ordering its matches,
 * and cutting the page asked for.
 *
 * @packageDocumentation
 */

/** One page of a search's matches, and where the pages beside it start. */
interface SearchPage {
  readonly matches: readonly StoredResource.Type[]
  readonly nextPageOffset: Option.Option<number>
  readonly previousPageOffset: Option.Option<number>
}

/** How many matches a page holds when the search doesn't say, as HFS is configured. */
const DEFAULT_PAGE_SIZE = 20
/** The most matches a page holds, whatever the search says, as HFS is configured. */
const MAX_PAGE_SIZE = 1000

/** The parameters that shape the answer rather than filter it. */
const COUNT = '_count'
const CURSOR = '_cursor'
const OFFSET = '_offset'
const SORT = '_sort'

/** What a `_sort` key starts with to sort descending: `-date`. */
const DESCENDING_MARK = '-'

/** `_count`: `0` asks for no matches at all, and so for no further page. */
const PageSize = Schema.NumberFromString.pipe(Schema.int(), Schema.nonNegative())
/** `_cursor` and `_offset` alike: how many matches the earlier pages carried. */
const PageOffset = Schema.NumberFromString.pipe(Schema.int(), Schema.nonNegative())

/** The parameter `resourceType` is searched or sorted by as `name`, or the refusal naming it. */
const parameterNamed = (
  resourceType: string,
  name: string
): Either.Either<SearchParameter.Type, Refusal.Type> =>
  Either.fromOption(searchParameterNamed(resourceType, name), () =>
    Refusal.UnsupportedSearchParameter({ resourceType, name })
  )

/** One `_sort` key as written: a parameter name, `-` in front for descending. */
const readSortKey = (
  resourceType: string,
  written: string
): Either.Either<SearchQuery.SortKey, Refusal.Type> => {
  const isDescending = written.startsWith(DESCENDING_MARK)
  return Either.map(
    parameterNamed(resourceType, isDescending ? written.slice(DESCENDING_MARK.length) : written),
    (parameter) => ({ parameter, direction: isDescending ? 'descending' : 'ascending' })
  )
}

/** `written`, the value `name` was given, decoded by `schema`, or the refusal naming it. */
const readControlValue = <A>(
  schema: Schema.Schema<A, string>,
  name: string,
  written: string
): Either.Either<A, Refusal.Type> =>
  Either.mapLeft(Schema.decodeEither(schema)(written), () =>
    Refusal.MalformedSearchValue({ name, value: written })
  )

/**
 * The search `parameters` ask of `resourceType`: `_count`, `_cursor`,
 * `_offset` and `_sort` read as the page and the order, every other name as a filter.
 * Refused on a name the type's table lacks, and on a value its kind cannot
 * read.
 */
const searchQueryOf = (
  resourceType: string,
  parameters: URLSearchParams
): Either.Either<SearchQuery.Type, Refusal.Type> =>
  Either.all({
    filters: Either.all(
      Arr.filterMap(Arr.fromIterable(parameters), ([name, written]) =>
        [COUNT, CURSOR, OFFSET, SORT].includes(name)
          ? Option.none()
          : Option.some(
              Either.flatMap(parameterNamed(resourceType, name), (parameter) =>
                SearchQuery.readFilter(parameter, written)
              )
            )
      )
    ),
    sortKeys: Either.all(
      parameters
        .getAll(SORT)
        .flatMap((written) => written.split(','))
        .map((written) => readSortKey(resourceType, written))
    ),
    pageSize: Either.transposeMapOption(Option.fromNullable(parameters.get(COUNT)), (written) =>
      readControlValue(PageSize, COUNT, written)
    ),
    pageOffset: pipe(
      Arr.findFirst([CURSOR, OFFSET], (name) => parameters.has(name)),
      Either.transposeMapOption((name) =>
        readControlValue(PageOffset, name, parameters.get(name) ?? '')
      ),
      Either.map(Option.getOrElse(() => 0))
    ),
  }).pipe(Either.map((query) => ({ resourceType, ...query })))

/** Missing values after every present one, whichever way the present ones are ordered. */
const missingLast = <A>(order: Order.Order<A>): Order.Order<Option.Option<A>> =>
  Order.reverse(Option.getOrder(Order.reverse(order)))

/** A reference as it sorts: its literal as `Type/id`, or its canonical URL. */
const sortTextOfReference = (value: ReferenceValue): string =>
  ReferenceValue.$match(value, {
    Literal: ({ literalReference }) => `${literalReference.resourceType}/${literalReference.id}`,
    Canonical: ({ url }) => url,
  })

/** A bound of a period as it sorts, one left open before or after every instant. */
const sortInstantOf = (bound: Option.Option<DateTime.Utc>, whenOpen: number): number =>
  Option.match(bound, { onNone: () => whenOpen, onSome: DateTime.toEpochMillis })

/**
 * `resources` sorted by `sortKey`, a resource with no value last in either
 * direction. Of several values, the least decides an ascending sort and the
 * greatest a descending one; a date counts from where its period starts
 * ascending, and from where it ends descending. Text sorts by its characters'
 * codes, so every capital comes before `a`. Resources whose values tie keep
 * the order they came in.
 *
 * @remarks
 * `Arr.sortWith` reads each resource's value once. An `Order` over resources
 * would read two at every comparison, and reading a date decodes it.
 */
const sortedBySortKey = (
  resources: readonly StoredResource.Type[],
  { parameter, direction }: SearchQuery.SortKey
): readonly StoredResource.Type[] => {
  const isAscending = direction === 'ascending'
  const sortedByValues = <A>(
    ascendingOrder: Order.Order<A>,
    sortValuesOf: (resource: StoredResource.Type) => readonly A[]
  ): readonly StoredResource.Type[] => {
    const valueOrder = isAscending ? ascendingOrder : Order.reverse(ascendingOrder)
    return Arr.sortWith(
      resources,
      (resource) =>
        Option.map(
          Option.liftPredicate(sortValuesOf(resource), Arr.isNonEmptyReadonlyArray),
          Arr.min(valueOrder)
        ),
      missingLast(valueOrder)
    )
  }
  return Match.value(parameter.kind).pipe(
    Match.when('token', () =>
      sortedByValues(Order.string, (resource) =>
        readCodings(parameter, resource).map(({ code }) => code)
      )
    ),
    Match.when('reference', () =>
      sortedByValues(Order.string, (resource) =>
        readReferences(parameter, resource).map(sortTextOfReference)
      )
    ),
    Match.when('string', () =>
      sortedByValues(Order.string, (resource) => readStrings(parameter, resource))
    ),
    Match.when('date', () =>
      sortedByValues(Order.number, (resource) =>
        readPeriods(parameter, resource).map(({ lowerBound, upperBound }) =>
          isAscending
            ? sortInstantOf(lowerBound, Number.NEGATIVE_INFINITY)
            : sortInstantOf(upperBound, Number.POSITIVE_INFINITY)
        )
      )
    ),
    Match.exhaustive
  )
}

/** `resources`, the last updated first: the order of a search that names none. */
const lastUpdatedFirst = (
  resources: readonly StoredResource.Type[]
): readonly StoredResource.Type[] =>
  Arr.sortWith(resources, ({ meta }) => meta.lastUpdated, Order.reverse(DateTime.Order))

/**
 * `resources` in the order of `sortKeys`, or the last updated first when
 * there are none, ties broken by id. Each sort keeps the order of what ties
 * in it, so the first key, which decides most, sorts last.
 */
const sortedBySortKeys = (
  resources: readonly StoredResource.Type[],
  sortKeys: readonly SearchQuery.SortKey[]
): readonly StoredResource.Type[] => {
  const byId = Arr.sortWith(resources, ({ id }) => id, Order.string)
  return Arr.isEmptyReadonlyArray(sortKeys)
    ? lastUpdatedFirst(byId)
    : Arr.reduceRight(sortKeys, byId, sortedBySortKey)
}

/** The page of `store` that `query` asks for. */
const search = (store: ResourceStore.Type, query: SearchQuery.Type): SearchPage => {
  const matches = sortedBySortKeys(
    Arr.filter(ResourceStore.ofType(store, query.resourceType), (resource) =>
      query.filters.every((filter) => matchesFilter(filter, resource))
    ),
    query.sortKeys
  )
  const { pageOffset } = query
  const pageSize = Math.min(
    Option.getOrElse(query.pageSize, () => DEFAULT_PAGE_SIZE),
    MAX_PAGE_SIZE
  )
  const pageEnd = pageOffset + pageSize
  return {
    matches: matches.slice(pageOffset, pageEnd),
    nextPageOffset: Option.liftPredicate(pageEnd, (end) => pageSize > 0 && end < matches.length),
    previousPageOffset: Option.liftPredicate(
      Math.max(0, pageOffset - pageSize),
      () => pageOffset > 0
    ),
  }
}

/** `query`'s `_sort` as written: each key's name, `-` in front for descending. */
const writtenSortOf = (sortKeys: Arr.NonEmptyReadonlyArray<SearchQuery.SortKey>): string =>
  sortKeys
    .map(({ parameter, direction }) =>
      direction === 'descending' ? `${DESCENDING_MARK}${parameter.name}` : parameter.name
    )
    .join(',')

/**
 * The parameter `query`'s links name a page by. HFS keeps no cursor for a
 * search sorted by several keys, and counts matches instead, so a client that
 * follows cursors alone can read only that search's first page.
 */
const pageParameterOf = ({ sortKeys }: SearchQuery.Type): string =>
  sortKeys.length > 1 ? OFFSET : CURSOR

/** `query` as the target of a `GET` that repeats it, at `pageOffset` when it names one. */
const targetOf = (query: SearchQuery.Type, pageOffset: Option.Option<number>): string => {
  const parameters = new URLSearchParams([
    ...query.filters.map(({ parameter, written }) => [parameter.name, written]),
    ...Option.toArray(
      Option.map(Option.liftPredicate(query.sortKeys, Arr.isNonEmptyReadonlyArray), (sortKeys) => [
        SORT,
        writtenSortOf(sortKeys),
      ])
    ),
    ...Option.toArray(Option.map(query.pageSize, (pageSize) => [COUNT, String(pageSize)])),
    ...Option.toArray(Option.map(pageOffset, (offset) => [pageParameterOf(query), String(offset)])),
  ])
  return parameters.size === 0
    ? query.resourceType
    : `${query.resourceType}?${parameters.toString()}`
}

/** A searchset's link to `query`, absolute under `baseUrl`. */
const linkOf = (
  baseUrl: URL,
  query: SearchQuery.Type,
  relation: 'self' | 'next' | 'previous' | 'first',
  pageOffset: Option.Option<number>
): { readonly relation: string; readonly url: string } => ({
  relation,
  url: urlUnderBase(baseUrl, targetOf(query, pageOffset)).href,
})

/** `page`'s links: itself, then the pages after and before it and the first, where there are others. */
const linksOf = (
  baseUrl: URL,
  query: SearchQuery.Type,
  { nextPageOffset, previousPageOffset }: SearchPage
): readonly { readonly relation: string; readonly url: string }[] => [
  linkOf(
    baseUrl,
    query,
    'self',
    Option.liftPredicate(query.pageOffset, (offset) => offset > 0)
  ),
  ...(Option.isSome(nextPageOffset) ? [linkOf(baseUrl, query, 'next', nextPageOffset)] : []),
  ...(Option.isSome(previousPageOffset)
    ? [linkOf(baseUrl, query, 'previous', previousPageOffset)]
    : []),
  ...(Option.isSome(nextPageOffset) || Option.isSome(previousPageOffset)
    ? [linkOf(baseUrl, query, 'first', Option.none())]
    : []),
]

/**
 * `page` as the `searchset` Bundle answered: one `match` entry per resource
 * with its `fullUrl`, and the page's links.
 */
const searchsetOf = (baseUrl: URL, query: SearchQuery.Type, page: SearchPage): unknown => ({
  resourceType: 'Bundle',
  type: 'searchset',
  link: linksOf(baseUrl, query, page),
  entry: page.matches.map((resource) => ({
    fullUrl: urlUnderBase(baseUrl, StoredResource.literalReferenceOf(resource)).href,
    resource: StoredResource.jsonOf(resource),
    search: { mode: 'match' },
  })),
})

export { search, type SearchPage, searchQueryOf, searchsetOf }
