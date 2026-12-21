import { Array as Arr, DateTime, Either, Match, Option, Order, pipe, Schema } from 'effect'

import { urlUnderBase } from '../entities/fhir-exchange.ts'
import * as Refusal from '../entities/refusal.ts'
import * as ResourceStore from '../entities/resource-store.ts'
import type * as SearchParameter from '../entities/search-parameter.ts'
import * as SearchQuery from '../entities/search-query.ts'
import * as StoredResource from '../entities/stored-resource.ts'
import { foldedText, matchesFilter } from './matches-filter.ts'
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

/** One page of a search's matches, and where the next page starts if there is one. */
interface SearchPage {
  readonly matches: readonly StoredResource.Type[]
  readonly nextPageOffset: Option.Option<number>
}

/** The parameters that shape the answer rather than filter it. */
const COUNT = '_count'
const CURSOR = '_cursor'
const SORT = '_sort'

/** What a `_sort` key starts with to sort descending: `-date`. */
const DESCENDING_MARK = '-'

/** `_count`: a page holds at least one match, so paging always moves on. */
const PageSize = Schema.NumberFromString.pipe(Schema.int(), Schema.positive())
/** `_cursor`: the matches the earlier pages carried. */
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
 * The search `parameters` ask of `resourceType`: `_count`, `_cursor` and
 * `_sort` read as the page and the order, every other name as a filter.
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
        [COUNT, CURSOR, SORT].includes(name)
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
    pageOffset: Either.transposeMapOption(Option.fromNullable(parameters.get(CURSOR)), (written) =>
      readControlValue(PageOffset, CURSOR, written)
    ).pipe(Either.map(Option.getOrElse(() => 0))),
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

/**
 * The order `sortKey` puts resources in: by the first value its parameter
 * reads on each (a date by where its period starts, a string folded), a
 * resource with no value last in either direction.
 */
const orderOfSortKey = ({
  parameter,
  direction,
}: SearchQuery.SortKey): Order.Order<StoredResource.Type> => {
  const bySortValue = <A>(
    valueOrder: Order.Order<A>,
    sortValueOf: (resource: StoredResource.Type) => Option.Option<A>
  ): Order.Order<StoredResource.Type> =>
    Order.mapInput(
      missingLast(direction === 'ascending' ? valueOrder : Order.reverse(valueOrder)),
      sortValueOf
    )
  return Match.value(parameter.kind).pipe(
    Match.when('token', () =>
      bySortValue(Order.string, (resource) =>
        Option.map(Arr.head(readCodings(parameter, resource)), ({ code }) => code)
      )
    ),
    Match.when('reference', () =>
      bySortValue(Order.string, (resource) =>
        Option.map(Arr.head(readReferences(parameter, resource)), sortTextOfReference)
      )
    ),
    Match.when('string', () =>
      bySortValue(Order.string, (resource) =>
        Option.map(Arr.head(readStrings(parameter, resource)), foldedText)
      )
    ),
    Match.when('date', () =>
      bySortValue(DateTime.Order, (resource) =>
        Option.flatMap(Arr.head(readPeriods(parameter, resource)), ({ lowerBound }) => lowerBound)
      )
    ),
    Match.exhaustive
  )
}

/** The order of `sortKeys`, ties broken by id. */
const orderOf = (sortKeys: readonly SearchQuery.SortKey[]): Order.Order<StoredResource.Type> =>
  Order.combineAll([
    ...sortKeys.map(orderOfSortKey),
    Order.mapInput(Order.string, (resource: StoredResource.Type) => resource.id),
  ])

/** The page of `store` that `query` asks for. */
const search = (store: ResourceStore.Type, query: SearchQuery.Type): SearchPage => {
  const matches = pipe(
    ResourceStore.ofType(store, query.resourceType),
    Arr.filter((resource) => query.filters.every((filter) => matchesFilter(filter, resource))),
    Arr.sortBy(orderOf(query.sortKeys))
  )
  const pageEnd = Option.match(query.pageSize, {
    onNone: () => matches.length,
    onSome: (pageSize) => query.pageOffset + pageSize,
  })
  return {
    matches: matches.slice(query.pageOffset, pageEnd),
    nextPageOffset: Option.liftPredicate(pageEnd, (end) => end < matches.length),
  }
}

/** `query`'s `_sort` as written: each key's name, `-` in front for descending. */
const writtenSortOf = (sortKeys: Arr.NonEmptyReadonlyArray<SearchQuery.SortKey>): string =>
  sortKeys
    .map(({ parameter, direction }) =>
      direction === 'descending' ? `${DESCENDING_MARK}${parameter.name}` : parameter.name
    )
    .join(',')

/** `query` at `pageOffset`, as the target of a `GET` that repeats it. */
const targetAtOffset = (query: SearchQuery.Type, pageOffset: number): string => {
  const parameters = new URLSearchParams([
    ...query.filters.map(({ parameter, written }) => [parameter.name, written]),
    ...Option.toArray(
      Option.map(Option.liftPredicate(query.sortKeys, Arr.isNonEmptyReadonlyArray), (sortKeys) => [
        SORT,
        writtenSortOf(sortKeys),
      ])
    ),
    ...Option.toArray(Option.map(query.pageSize, (pageSize) => [COUNT, String(pageSize)])),
    [CURSOR, String(pageOffset)],
  ])
  return `${query.resourceType}?${parameters.toString()}`
}

/**
 * `page` as the `searchset` Bundle answered: one `match` entry per resource
 * with its `fullUrl`, and a `next` link (the same search at the next
 * `_cursor`, absolute under `baseUrl`) when another page follows.
 */
const searchsetOf = (baseUrl: URL, query: SearchQuery.Type, page: SearchPage): unknown => ({
  resourceType: 'Bundle',
  type: 'searchset',
  link: Option.toArray(
    Option.map(page.nextPageOffset, (pageOffset) => ({
      relation: 'next',
      url: urlUnderBase(baseUrl, targetAtOffset(query, pageOffset)).href,
    }))
  ),
  entry: page.matches.map((resource) => ({
    fullUrl: urlUnderBase(baseUrl, StoredResource.literalReferenceOf(resource)).href,
    resource: StoredResource.jsonOf(resource),
    search: { mode: 'match' },
  })),
})

export { search, type SearchPage, searchQueryOf, searchsetOf }
