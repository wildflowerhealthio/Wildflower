// oxlint-disable import/max-dependencies -- both stages meet here: each one's search, the name rule, and what says an exact match is another entity
/**
 * Matching resources against the store as FHIR's `$match` does, client side
 * and for every searchable type: queries in, one search result per query
 * out, a whole batch at once.
 *
 * @packageDocumentation
 */

import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array, Data, Effect, Equivalence, HashMap, Option, pipe, Record } from 'effect'

import type { IdentifierAndReference } from '../data-types/index.ts'
import { type FhirResourceWithId, sameStoredResource } from '../resources/fhir-resource-with-id.ts'
import { isOfResourceType } from '../resources/fhir-resource.ts'
import * as LogicalReference from '../resources/logical-reference.ts'
import type * as ResourceType from '../resources/resource-type.ts'
import * as TokenSearchParam from '../resources/search/token-search-param.ts'
import * as EvidenceOfDifferentEntities from './evidence-of-different-entities.ts'
import type { FhirR4ResourcesHttpApiClient } from './fhir-r4-resources-http-api-client.ts'
import * as HumanNameMatching from './human-name-matching.ts'
import * as MatchBasis from './match-basis.ts'
import * as MatchGrade from './match-grade.ts'
import * as MatchQuery from './match-query.ts'
import {
  isSearchableResourceType,
  searchByIdentifiers,
  type SearchFailure,
} from './search-by-type.ts'
import type {
  MatchWithoutResource,
  NextLinkWithoutCursor,
  PageTokenRepeated,
} from './search-pages.ts'

/**
 * A match: a stored resource found for a query, a candidate, once graded.
 * It holds what it is a match of the query's resource on, which gives its
 * grade ({@link gradeOf}). A match by name only has its basis from its
 * type's name-matching rule, which says what the names agree on; a match
 * by identifier has its from `gradeCandidatesByIdentifier`.
 */
interface Type {
  readonly resource: FhirResourceWithId
  readonly basis: MatchBasis.Type
}

/** The grade of `match`: the one its basis gives (`MatchBasis.gradeOf`). */
const gradeOf = ({ basis }: Type): MatchGrade.Type => MatchBasis.gradeOf(basis)

/**
 * The only one of `matches` graded `certain`. `None` when none is, and when
 * several are: only the one stored resource that answers to a query's
 * identifiers is graded so (`MatchBasis.gradeOf`), and a caller acts on
 * this answer with nobody asked, so it does not take that on trust.
 */
const onlyCertainMatchAmong = (matches: readonly Type[]): Option.Option<FhirResourceWithId> =>
  onlyElement(matches.filter((match) => gradeOf(match) === 'certain')).pipe(
    Option.map(({ resource }) => resource)
  )

/**
 * What a match found for one query: stored resources carrying one of its
 * identifiers, stored resources whose names agree with its resource's,
 * both, or nothing. Both only when every one found by identifier is
 * evidently another entity: a query goes to the name stage only then, or
 * when nothing was found for it by identifier ({@link goesToNameStage}).
 */
type SearchResult = Data.TaggedEnum<{
  /** `candidatesCarryingIdentifier`: the stored resources carrying an identifier of the query, each once, in the order the identifier search found them, not yet graded (`gradeCandidatesByIdentifier`). */
  ExactMatches: {
    readonly candidatesCarryingIdentifier: Array.NonEmptyReadonlyArray<FhirResourceWithId>
  }
  /** `matchesByNameOnly`: the stored resources whose names agree with the query's resource's on something, each a match on that (`MatchBasis.ByNameOnly`), best grade first. */
  FuzzyMatches: { readonly matchesByNameOnly: Array.NonEmptyReadonlyArray<Type> }
  /**
   * Both: `candidatesCarryingIdentifier` as `ExactMatches` holds them, each
   * evidently another entity than the query's resource
   * (`EvidenceOfDifferentEntities.betweenResources`), and
   * `matchesByNameOnly` as `FuzzyMatches` holds them, none of them one of
   * those candidates.
   */
  ExactAndFuzzyMatches: {
    readonly candidatesCarryingIdentifier: Array.NonEmptyReadonlyArray<FhirResourceWithId>
    readonly matchesByNameOnly: Array.NonEmptyReadonlyArray<Type>
  }
  /** Nothing, by identifier or by name. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NothingFound: Record<never, never>
}>

const { ExactMatches, FuzzyMatches, ExactAndFuzzyMatches, NothingFound, $match } =
  Data.taggedEnum<SearchResult>()

/** What a match is asked for, as `$match` names its parameters. */
interface Options {
  /** Give exact matches only: no stored resource is fetched to compare by name. */
  readonly onlyCertainMatches: boolean
}

/** What a match can fail with: any failed search. A failed search is not "no match". */
type Failure = SearchFailure | MatchWithoutResource | PageTokenRepeated | NextLinkWithoutCursor

/** How many searches of different resource types run at once. */
const SEARCH_CONCURRENCY = 4

/** The key a resource of `resourceType` carrying `identifier` is found under. */
const identifierKey = (
  resourceType: ResourceType.Type,
  identifier: IdentifierAndReference.QualifiedIdentifierType
): LogicalReference.Key => LogicalReference.key(LogicalReference.make(resourceType, identifier))

/** `identifiers` without repeats, by the token each is searched as. */
const distinctIdentifiers = (
  identifiers: Array.NonEmptyReadonlyArray<IdentifierAndReference.QualifiedIdentifierType>
): Array.NonEmptyReadonlyArray<IdentifierAndReference.QualifiedIdentifierType> =>
  Array.dedupeWith(
    identifiers,
    Equivalence.mapInput(Equivalence.string, TokenSearchParam.fromQualifiedIdentifier)
  )

/**
 * Fetches every stored resource carrying any identifier of `queries`: one
 * `searchByIdentifiers` per searchable type a query names an identifier of,
 * every identifier of every query of the type in it, the types
 * {@link SEARCH_CONCURRENCY} at a time. A type with no such identifier, and
 * a type with no identifier search (`Binary`, `Provenance`), sends nothing.
 */
const fetchStoredByIdentifiers = (
  queries: readonly MatchQuery.Type[]
): Effect.Effect<readonly FhirResourceWithId[], Failure, FhirR4ResourcesHttpApiClient> =>
  pipe(
    Array.groupBy(queries, ({ resourceType }) => resourceType),
    Record.toEntries,
    Array.filterMap(([resourceType, queriesOfType]) =>
      Option.all([
        Option.liftPredicate(resourceType, isSearchableResourceType),
        Option.liftPredicate(
          queriesOfType.flatMap(({ identifier }) => identifier),
          Array.isNonEmptyReadonlyArray<IdentifierAndReference.QualifiedIdentifierType>
        ),
      ])
    ),
    (searches) =>
      Effect.forEach(
        searches,
        ([resourceType, identifiers]) =>
          searchByIdentifiers(resourceType, distinctIdentifiers(identifiers)),
        { concurrency: SEARCH_CONCURRENCY }
      ),
    Effect.map(Array.flatten)
  )

/** The keys `resource` is found under: one per qualified identifier it carries ({@link identifierKey}). */
const identifierKeysOf = (resource: FhirResourceWithId): readonly LogicalReference.Key[] =>
  MatchQuery.qualifiedIdentifiersOf(resource).map((identifier) =>
    identifierKey(resource.resourceType, identifier)
  )

/** The stored resources found under each key, every resource of `stored` under its {@link identifierKeysOf}. */
type IdentifierIndex = Record.ReadonlyRecord<string, readonly FhirResourceWithId[]>

/** `stored` under the key of every qualified identifier it carries ({@link identifierKeysOf}). */
const indexByIdentifier = (stored: readonly FhirResourceWithId[]): IdentifierIndex =>
  pipe(
    stored,
    Array.flatMap((resource) => identifierKeysOf(resource).map((key) => [key, resource] as const)),
    Array.groupBy(([key]) => key),
    Record.map(Array.map(([, resource]) => resource))
  )

/** The stored resources of `index`, of `query`'s type, carrying any of its identifiers, each once. */
const storedCarryingIdentifiersOf = (
  index: IdentifierIndex,
  query: MatchQuery.Type
): readonly FhirResourceWithId[] =>
  pipe(
    query.identifier,
    Array.flatMap((identifier) =>
      Record.get(index, identifierKey(query.resourceType, identifier)).pipe(
        Option.getOrElse(() => [])
      )
    ),
    Array.dedupeWith(sameStoredResource),
    Array.filter(isOfResourceType(query.resourceType))
  )

/**
 * Whether `query` goes on to the name stage: more than certain matches
 * were asked for, it carries a resource that says enough to be compared by
 * name (`HumanNameMatching.canCompare`), and nothing found for it by
 * identifier may be its entity: nothing was found, or each of
 * `exactMatches` is evidently another entity than its resource
 * (`EvidenceOfDifferentEntities.betweenResources`).
 *
 * @remarks
 * Sources reuse numbers. When a Patient's number is a stranger's on the
 * server, her own record there, under another number, is found by name or
 * not at all.
 */
const goesToNameStage = (
  query: MatchQuery.Type,
  exactMatches: readonly FhirResourceWithId[],
  options: Options
): boolean =>
  !options.onlyCertainMatches &&
  Option.exists(
    query.resource,
    (queryResource) =>
      HumanNameMatching.canCompare(queryResource) &&
      exactMatches.every((stored) =>
        Option.isSome(EvidenceOfDifferentEntities.betweenResources(queryResource, stored))
      )
  )

/**
 * The name candidates of `queries`, by type: the stored resources worth
 * comparing by name with their resources, one `HumanNameMatching.searchCandidatesOfType`
 * per type matched by name, with the resources of every query of the type,
 * the types {@link SEARCH_CONCURRENCY} at a time.
 */
const searchNameCandidatesByType = (
  queries: readonly MatchQuery.Type[]
): Effect.Effect<
  HashMap.HashMap<ResourceType.Type, readonly FhirResourceWithId[]>,
  Failure,
  FhirR4ResourcesHttpApiClient
> =>
  Effect.forEach(
    Array.dedupe(
      queries
        .map(({ resourceType }) => resourceType)
        .filter(HumanNameMatching.isMatchedResourceType)
    ),
    (resourceType) =>
      Effect.map(
        HumanNameMatching.searchCandidatesOfType(
          resourceType,
          Array.filterMap(queries, ({ resource }) => resource)
        ),
        (nameCandidates) => [resourceType, nameCandidates] as const
      ),
    { concurrency: SEARCH_CONCURRENCY }
  ).pipe(Effect.map(HashMap.fromIterable))

/**
 * The resources of `nameCandidates` whose names agree with those of
 * `query`'s resource on anything (`HumanNameMatching.agreementBetween`), each a match by
 * name only, best grade first; none when `query` carries no resource.
 */
const fuzzyMatchesAmong = (
  query: MatchQuery.Type,
  nameCandidates: readonly FhirResourceWithId[]
): readonly Type[] =>
  pipe(
    Option.toArray(query.resource),
    Array.flatMap((queryResource) =>
      Array.filterMap(nameCandidates, (resource) =>
        HumanNameMatching.agreementBetween(queryResource, resource).pipe(
          Option.map((nameAgreement): Type => ({
            resource,
            basis: MatchBasis.ByNameOnly({
              nameAgreement,
              isBirthDateMissing: HumanNameMatching.isBirthDateMissing(queryResource, resource),
            }),
          }))
        )
      )
    ),
    Array.sortWith(gradeOf, MatchGrade.bestFirst)
  )

/**
 * The search result of one query: what was found for it by identifier
 * (`exactMatches`) and by name only (`fuzzyMatches`, none of which is one
 * of `exactMatches`), as the case that holds what there is.
 */
const makeSearchResult = (
  exactMatches: readonly FhirResourceWithId[],
  fuzzyMatches: readonly Type[]
): SearchResult => {
  if (Array.isNonEmptyReadonlyArray(exactMatches)) {
    return Array.isNonEmptyReadonlyArray(fuzzyMatches)
      ? ExactAndFuzzyMatches({
          candidatesCarryingIdentifier: exactMatches,
          matchesByNameOnly: fuzzyMatches,
        })
      : ExactMatches({ candidatesCarryingIdentifier: exactMatches })
  }
  if (Array.isNonEmptyReadonlyArray(fuzzyMatches))
    return FuzzyMatches({ matchesByNameOnly: fuzzyMatches })
  return NothingFound()
}

/**
 * The stored resources found exactly for each of `queries`: those carrying
 * any of its identifiers, each once, in the order the identifier search
 * found them. A query with no qualified identifier, or of a type with no
 * identifier search (`Binary`, `Provenance`), finds none.
 *
 * @returns One list per query, in the order of `queries`
 *
 * @remarks
 * One `searchByIdentifiers` per resource type for the whole batch, every
 * qualified identifier of every query of the type in it. This is
 * {@link search}'s identifier stage, without the grading or the name stage:
 * for a caller that only ever wants what an identifier names.
 */
const searchExactly = (
  queries: readonly MatchQuery.Type[]
): Effect.Effect<
  readonly (readonly FhirResourceWithId[])[],
  Failure,
  FhirR4ResourcesHttpApiClient
> =>
  fetchStoredByIdentifiers(queries).pipe(
    Effect.map(indexByIdentifier),
    Effect.map((storedByIdentifier) =>
      queries.map((query) => storedCarryingIdentifiersOf(storedByIdentifier, query))
    )
  )

/**
 * What each of `queries` matches in the store, as `$match` answers, in two
 * stages: by identifier for every searchable type, then by name for a query
 * of a type matched by name (`human-name-matching.ts`) that nothing found
 * by identifier may be the entity of ({@link goesToNameStage}).
 *
 * @param queries - The resources to match
 * @param options - `onlyCertainMatches`, as `$match` takes it
 * @returns One search result per query, in the order of `queries`
 *
 * @remarks
 * The identifier stage is {@link searchExactly}. A stored resource
 * carrying any of a query's identifiers is one of its exact matches,
 * whatever grade it then takes (`gradeCandidatesByIdentifier`).
 *
 * Unless `onlyCertainMatches`, a query that carries a resource saying
 * enough to be compared by name (`HumanNameMatching.canCompare`) goes on to
 * the name stage when it has no exact match, or every exact match of it is
 * evidently another entity. Its type's name-matching rule searches its name
 * candidates, one search set per type for the whole batch, and says what
 * the names of each agree with the query's resource on, client side. One
 * whose names agree on nothing is dropped, and so is one of its exact
 * matches; the rest are its fuzzy matches. Only Patient and Practitioner have a rule
 * (`human-name-matching.ts`).
 *
 * Searches of different types run {@link SEARCH_CONCURRENCY} at a time. Any
 * failed search fails the match: it is not "no match".
 */
const search = (
  queries: readonly MatchQuery.Type[],
  options: Options
): Effect.Effect<readonly SearchResult[], Failure, FhirR4ResourcesHttpApiClient> =>
  Effect.gen(function* () {
    const exactMatchesOfEach = yield* searchExactly(queries)
    const afterIdentifierStage = Array.zipWith(
      queries,
      exactMatchesOfEach,
      (query, exactMatches) => ({
        query,
        exactMatches,
        toNameStage: goesToNameStage(query, exactMatches, options),
      })
    )
    const nameCandidatesByType = yield* searchNameCandidatesByType(
      afterIdentifierStage.filter(({ toNameStage }) => toNameStage).map(({ query }) => query)
    )
    return afterIdentifierStage.map(({ query, exactMatches, toNameStage }) =>
      makeSearchResult(
        exactMatches,
        toNameStage
          ? fuzzyMatchesAmong(
              query,
              HashMap.get(nameCandidatesByType, query.resourceType).pipe(Option.getOrElse(() => []))
            ).filter(
              ({ resource }) =>
                !exactMatches.some((exactMatch) => sameStoredResource(exactMatch, resource))
            )
          : []
      )
    )
  })

/** The stored resources `searchResult` found exactly, by identifier; none when it found only fuzzy matches or nothing. */
const resourcesFoundExactlyByIdentifierOf = (
  searchResult: SearchResult
): readonly FhirResourceWithId[] =>
  $match(searchResult, {
    ExactMatches: ({ candidatesCarryingIdentifier }) => candidatesCarryingIdentifier,
    FuzzyMatches: () => [],
    ExactAndFuzzyMatches: ({ candidatesCarryingIdentifier }) => candidatesCarryingIdentifier,
    NothingFound: () => [],
  })

/** The fuzzy matches of `searchResult`, best grade first; none when it found only exact matches or nothing. */
const fuzzyMatchesOf = (searchResult: SearchResult): readonly Type[] =>
  $match(searchResult, {
    ExactMatches: () => [],
    FuzzyMatches: ({ matchesByNameOnly }) => matchesByNameOnly,
    ExactAndFuzzyMatches: ({ matchesByNameOnly }) => matchesByNameOnly,
    NothingFound: () => [],
  })

export {
  ExactAndFuzzyMatches,
  ExactMatches,
  FuzzyMatches,
  fuzzyMatchesOf,
  gradeOf,
  onlyCertainMatchAmong,
  search,
  searchExactly,
  NothingFound,
  resourcesFoundExactlyByIdentifierOf,
}
export type { Failure, Type, Options, SearchResult }
