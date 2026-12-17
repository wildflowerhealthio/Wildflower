/**
 * The stored records of one type the existing-record picker lists, read as
 * the reviewer types a search.
 *
 * @packageDocumentation
 */
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query'
import { useRunAuthed } from '@wildflowerhealthio/fhir-r4-react'
import {
  distinctByReference,
  type FhirR4ResourcesHttpApiClient,
  type ListedWhere,
  type MatchWithoutResource,
  type PageTokenRepeated,
  type SearchFailure,
  searchPageOfType,
  type SearchPages,
  searchPagesOfType,
} from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResourceWithId,
  StringSearchParam,
  TokenSearchParam,
} from '@wildflowerhealthio/fhir-r4/resources'
import { pagedQueryStatusOf, useDebouncedCallback } from '@wildflowerhealthio/react-kitchen-sink'
import { Data, type DateTime, Effect, Match, Option } from 'effect'
import { useCallback, useMemo, useState } from 'react'

import { SERVER_RESOURCES_QUERY_KEY } from '../../queries/keys.ts'
import { existingRecordTitleOf } from '../wording/row-text.ts'
import * as ExistingRecordQuery from './existing-record-query.ts'

/** How a list of server records is read: so many to a page, so many pages at most before it is said to be cut off. */
interface ListPaging {
  readonly pageSize: number
  readonly pageLimit: number
}

/** The picker's paging: 50 to a page, 10 pages at most. */
const LIST_PAGING: ListPaging = { pageSize: 50, pageLimit: 10 }

/** How long typing pauses before the text is searched for. */
const SEARCH_DELAY_MS = 300

/**
 * Where the list ends: at its last record (`Complete`), before pages read
 * as it scrolls (`MorePages`, with how many pages are read and whether the
 * next is being read), before a next page that failed to be read
 * (`NextPageFailed`, read again by `readNextPage`), or cut off by the page
 * limit (`CutOff`).
 */
type ListEnd = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Complete: Record<never, never>
  MorePages: {
    readonly readNextPage: () => void
    readonly isReading: boolean
    /** How many pages are read: a new count is a new end, observed afresh. */
    readonly pagesRead: number
  }
  NextPageFailed: {
    readonly readNextPage: () => void
  }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  CutOff: Record<never, never>
}>

const ListEnd = Data.taggedEnum<ListEnd>()

/**
 * What the search found: nothing yet (`Searching`), a failure before any
 * records were read (`Failed`, which is never "no records"), or the records
 * and where their list ends (`Found`), with whether they are the last
 * search's, shown while the next one is read (`isUpdating`).
 */
type ExistingRecordSearch = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Searching: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Failed: Record<never, never>
  Found: {
    readonly resources: readonly FhirResourceWithId[]
    readonly listEnd: ListEnd
    readonly isUpdating: boolean
  }
}>

const ExistingRecordSearch = Data.taggedEnum<ExistingRecordSearch>()

/**
 * One page as the picker reads it: its records, the token of the page after
 * it, and whether the page limit left pages unread. A search on the server is
 * read whole, as one page with no token after it.
 */
interface ReadPage {
  readonly matches: readonly FhirResourceWithId[]
  readonly nextPageToken: Option.Option<string>
  readonly truncated: boolean
}

/** A search's failures: the typed client's and its pager's. */
type ReadFailure = SearchFailure | MatchWithoutResource | PageTokenRepeated

/** A server search read whole, as the one page of its list. */
const wholeSearch = ({ matches, truncated }: SearchPages<FhirResourceWithId>): ReadPage => ({
  matches,
  nextPageToken: Option.none(),
  truncated,
})

/** The records each of `searches` finds, each once, in their order; cut off when any was. */
const unionOf = (
  searches: readonly SearchPages<FhirResourceWithId>[]
): SearchPages<FhirResourceWithId> => ({
  matches: distinctByReference(searches.flatMap(({ matches }) => matches)),
  truncated: searches.some(({ truncated }) => truncated),
})

/** Nothing searched, nothing found. */
const NONE_FOUND: Effect.Effect<SearchPages<FhirResourceWithId>> = Effect.succeed({
  matches: [],
  truncated: false,
})

/** The stored records of `resourceType` carrying `identifier` as a value of any system, or none for no identifier. */
const searchByIdentifierValue = (
  paging: ListPaging,
  resourceType: ExistingRecordQuery.QueriableResourceType,
  identifier: Option.Option<string>
): Effect.Effect<SearchPages<FhirResourceWithId>, ReadFailure, FhirR4ResourcesHttpApiClient> =>
  Option.match(identifier, {
    onNone: () => NONE_FOUND,
    onSome: (value) =>
      searchPagesOfType(resourceType, {
        ...paging,
        where: { identifier: TokenSearchParam.escape(value) },
      }),
  })

/**
 * What `query` reads: with no text, its page `pageToken` of every stored
 * record of the type (`searchPageOfType`), else the server's search read
 * whole: the Patients born on a date, and for a bare year those carrying it
 * as an identifier; the records whose name holds every word (a `name` search
 * for any of the words, each found kept only when its title holds them all),
 * and for one word those carrying it as an identifier.
 */
const readPageOf = (
  paging: ListPaging,
  now: DateTime.Zoned,
  resourceType: ExistingRecordQuery.QueriableResourceType,
  query: ExistingRecordQuery.Type,
  pageToken: Option.Option<string>
): Effect.Effect<ReadPage, ReadFailure, FhirR4ResourcesHttpApiClient> => {
  return ExistingRecordQuery.match(query, {
    Everything: () =>
      Effect.map(
        searchPageOfType(resourceType, { pageSize: paging.pageSize, pageToken }),
        (page): ReadPage => ({ ...page, truncated: false })
      ),
    BornOn: ({ birthdate, identifier }) =>
      Effect.all([
        searchPagesOfType('Patient', { ...paging, where: { birthdate: [birthdate] } }),
        searchByIdentifierValue(paging, 'Patient', identifier),
      ]).pipe(Effect.map((found) => wholeSearch(unionOf(found)))),
    NameOrIdentifier: ({ resourceType: queriableType, words, identifier }) => {
      const where: ListedWhere<ExistingRecordQuery.QueriableResourceType> = {
        name: StringSearchParam.anyOf(words),
      }
      return Effect.all([
        searchPagesOfType(queriableType, { ...paging, where }).pipe(
          Effect.map(({ matches, truncated }) => ({
            matches: matches.filter((resource) =>
              ExistingRecordQuery.holdsEveryWord(words, existingRecordTitleOf(now, resource))
            ),
            truncated,
          }))
        ),
        searchByIdentifierValue(paging, queriableType, identifier),
      ]).pipe(Effect.map((found) => wholeSearch(unionOf(found))))
    },
  })
}

/**
 * Where a list read so far ends: before a next page that failed while it is
 * not being read again, else before more pages while there is a next one to
 * read, else cut off when its last page read left pages unread (the
 * page limit), else at its last record.
 */
const listEndOf = ({
  pages,
  hasNextPage,
  isReadingNextPage,
  isNextPageFailed,
  readNextPage,
}: {
  readonly pages: readonly ReadPage[]
  readonly hasNextPage: boolean
  readonly isReadingNextPage: boolean
  readonly isNextPageFailed: boolean
  readonly readNextPage: () => void
}): ListEnd => {
  if (isNextPageFailed && !isReadingNextPage) return ListEnd.NextPageFailed({ readNextPage })
  if (hasNextPage) {
    return ListEnd.MorePages({
      readNextPage,
      isReading: isReadingNextPage,
      pagesRead: pages.length,
    })
  }
  const lastPage = pages.at(-1)
  const isCutOff =
    lastPage !== undefined && (lastPage.truncated || Option.isSome(lastPage.nextPageToken))
  return isCutOff ? ListEnd.CutOff() : ListEnd.Complete()
}

/** What {@link useExistingRecordSearch} gives the picker: the field's text, its change, and what it finds. */
interface ExistingRecordSearchField {
  /** The search field's text as typed. */
  readonly searchText: string
  readonly changeSearchText: (next: string) => void
  /** The text last searched for, once typing paused. */
  readonly searchedText: string
  /** What it asks for (`ExistingRecordQuery.fromSearchText`). */
  readonly searchQuery: ExistingRecordQuery.Type
  /** What the server search found, or that it is still searching or failed. */
  readonly serverSearch: ExistingRecordSearch
}

/**
 * The stored records of `resourceType` the search field's text finds, the
 * text searched for once typing pauses for {@link SEARCH_DELAY_MS}, read
 * `paging`'s page size to a page.
 *
 * @remarks
 * Blank text lists every server record of the type a page at a time, the
 * next page read as the list's end scrolls into view, up to the page limit,
 * then said to be cut off. Any other text is searched on the server
 * (`ExistingRecordQuery`: born on a date, by name, by identifier), each
 * search up to the page limit. While a search is
 * read, the last one's records stay listed. Every read is keyed under
 * `SERVER_RESOURCES_QUERY_KEY`, so a write that lands invalidates it, and is
 * never stale on its own: nothing else changes the server under a review.
 */
const useExistingRecordSearch = (
  paging: ListPaging,
  now: DateTime.Zoned,
  resourceType: ExistingRecordQuery.QueriableResourceType
): ExistingRecordSearchField => {
  const runAuthed = useRunAuthed()
  const [searchText, setSearchText] = useState('')
  const [searchedText, setSearchedText] = useState('')
  const debouncedSearch = useDebouncedCallback(setSearchedText, SEARCH_DELAY_MS)
  const searchQuery = useMemo(
    () => ExistingRecordQuery.fromSearchText(resourceType, searchedText),
    [resourceType, searchedText]
  )

  const pages = useInfiniteQuery({
    queryKey: [
      ...SERVER_RESOURCES_QUERY_KEY,
      'existing',
      resourceType,
      paging.pageSize,
      paging.pageLimit,
      searchedText.trim(),
    ] as const,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }): Promise<ReadPage> =>
      runAuthed(readPageOf(paging, now, resourceType, searchQuery, Option.fromNullable(pageParam))),
    getNextPageParam: (lastPage, read): string | null =>
      read.length >= paging.pageLimit ? null : Option.getOrNull(lastPage.nextPageToken),
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    retry: false,
  })

  const {
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    isPlaceholderData,
    data,
  } = pages
  const readNextPage = useCallback((): void => {
    void fetchNextPage()
  }, [fetchNextPage])

  const resources = useMemo(
    (): readonly FhirResourceWithId[] => data?.pages.flatMap(({ matches }) => matches) ?? [],
    [data]
  )

  const listEnd = useMemo(
    () =>
      listEndOf({
        pages: data?.pages ?? [],
        hasNextPage,
        isReadingNextPage: isFetchingNextPage,
        isNextPageFailed: isFetchNextPageError,
        readNextPage,
      }),
    [data, hasNextPage, isFetchingNextPage, isFetchNextPageError, readNextPage]
  )

  const handleSearchTextChange = (next: string): void => {
    setSearchText(next)
    debouncedSearch.call(next)
  }

  const serverSearchNow = (): ExistingRecordSearch =>
    Match.value(pagedQueryStatusOf(pages)).pipe(
      Match.when({ kind: 'loading' }, () => ExistingRecordSearch.Searching()),
      Match.when({ kind: 'failed' }, () => ExistingRecordSearch.Failed()),
      Match.orElse(() =>
        ExistingRecordSearch.Found({ resources, listEnd, isUpdating: isPlaceholderData })
      )
    )

  return {
    searchText,
    changeSearchText: handleSearchTextChange,
    searchedText,
    searchQuery,
    serverSearch: serverSearchNow(),
  }
}

export { ExistingRecordSearch, LIST_PAGING, ListEnd, useExistingRecordSearch }
export type { ExistingRecordSearchField, ListPaging }
