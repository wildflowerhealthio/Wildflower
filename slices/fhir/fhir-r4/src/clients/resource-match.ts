import { Array, Data, Effect, Equivalence, HashMap, Option, pipe, Record, Schema } from 'effect'

import type { IdentifierAndReference } from '../data-types/index.ts'
import { type FhirResourceWithId, sameStoredResource } from '../resources/fhir-resource-with-id.ts'
import type { FhirResource } from '../resources/fhir-resource.ts'
import * as LogicalReference from '../resources/logical-reference.ts'
import type * as ResourceType from '../resources/resource-type.ts'
import * as DateSearchParam from '../resources/search/date-search-param.ts'
import * as StringSearchParam from '../resources/search/string-search-param.ts'
import * as TokenSearchParam from '../resources/search/token-search-param.ts'
import type { FhirR4ResourcesHttpApiClient } from './fhir-r4-resources-http-api-client.ts'
import * as MatchGrade from './match-grade.ts'
import * as MatchQuery from './match-query.ts'
import {
  distinctByReference,
  isSearchableResourceType,
  searchAnyOf,
  searchByIdentifiers,
  type SearchFailure,
} from './search-by-type.ts'
import type {
  MatchWithoutResource,
  NextLinkWithoutCursor,
  PageTokenRepeated,
} from './search-pages.ts'

/**
 * Matching resources against the store as FHIR's `$match` does, client side
 * and for every searchable type: queries in, one search result per query
 * out, a whole batch at once.
 *
 * @packageDocumentation
 */

/**
 * A stored resource a search found, and its grade as a match of the query's
 * resource: a fuzzy match's from its type's rule, an exact match's from
 * {@link exactMatchGradeOf}.
 */
interface GradedMatch {
  readonly resource: FhirResourceWithId
  readonly grade: MatchGrade.Type
}

/**
 * What a match found for one query: stored resources carrying one of its
 * identifiers, stored resources its type's rule grades as matching its
 * resource, or nothing. Never both kinds: a query goes to the name stage
 * only when nothing was found for it by identifier.
 */
type SearchResult = Data.TaggedEnum<{
  /** Stored resources carrying an identifier of the query, each once, in the order the identifier search found them. */
  ExactMatches: { readonly resources: Array.NonEmptyReadonlyArray<FhirResourceWithId> }
  /** Stored resources its type's rule grades as matches of the query's resource, best grade first. */
  FuzzyMatches: { readonly matches: Array.NonEmptyReadonlyArray<GradedMatch> }
  /** Nothing, by identifier or by name. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NothingFound: Record<never, never>
}>

const { ExactMatches, FuzzyMatches, NothingFound, $match } = Data.taggedEnum<SearchResult>()

/** What a match is asked for, as `$match` names its parameters. */
interface Options {
  /** Give exact matches only: no stored resource is fetched to grade by name. */
  readonly onlyCertainMatches: boolean
}

/** What a match can fail with: any failed search. A failed search is not "no match". */
type Failure = SearchFailure | MatchWithoutResource | PageTokenRepeated | NextLinkWithoutCursor

/** How many searches of different resource types run at once. */
const SEARCH_CONCURRENCY = 4

/** Every resource type a resource is matched by name as well as by identifier: one with a row in {@link nameRulesByType}. */
type NameRuledResourceType = 'Patient' | 'Practitioner'

/** What the name stage's search for one type finds: the stored resources it grades the queries' resources against. */
type NameStageSearch = Effect.Effect<
  readonly FhirResourceWithId[],
  Failure,
  FhirR4ResourcesHttpApiClient
>

/** What {@link nameRulesByType} holds for one resource type: how the name stage searches its resources, and how it grades them. */
interface NameRule<TResourceType extends NameRuledResourceType> {
  /**
   * The stored resources `queryResources` are graded against: every stored
   * resource any of them can grade as a match, and others, which grade as no
   * match. Nothing is sent when no query resource gives a value to search by.
   */
  readonly searchGradable: (
    queryResources: readonly MatchQuery.ResourceOf<TResourceType>[]
  ) => NameStageSearch
  /** Texts two resources share at least one of whenever either grades the other. */
  readonly gradingKeysOf: (resource: MatchQuery.ResourceOf<TResourceType>) => readonly string[]
  /** Whether `queryResource` can grade any stored resource: when not, nothing is fetched for it. */
  readonly canGrade: (queryResource: MatchQuery.ResourceOf<TResourceType>) => boolean
  /** The grade `storedResource` takes as a match of `queryResource`; `None` when it is no match. */
  readonly grade: (
    queryResource: MatchQuery.ResourceOf<TResourceType>,
    storedResource: MatchQuery.ResourceOf<TResourceType>
  ) => Option.Option<MatchGrade.Type>
}

/**
 * `values` searched by `search` ({@link searchAnyOf}), or nothing sent and
 * nothing found when there are none.
 */
const searchUnlessEmpty = <Value>(
  values: readonly Value[],
  search: (values: Array.NonEmptyReadonlyArray<Value>) => NameStageSearch
): NameStageSearch => (Array.isNonEmptyReadonlyArray(values) ? search(values) : Effect.succeed([]))

/**
 * Every stored Patient born on a birth date of `queryResources`, however its
 * name is written: a `birthdate` search ORing the distinct dates
 * (`DateSearchParam.AnyOf`), a chunk of them at a time ({@link searchAnyOf}).
 */
const searchPatientsBornOn = (
  queryResources: readonly MatchQuery.ResourceOf<'Patient'>[]
): NameStageSearch =>
  searchUnlessEmpty(
    pipe(
      Array.dedupe(
        Array.filterMap(queryResources, ({ birthDate }) => Option.fromNullable(birthDate))
      ),
      Array.filterMap((birthDate) => Schema.decodeOption(DateSearchParam.Schema)(birthDate))
    ),
    (birthDates) =>
      searchAnyOf('Patient', birthDates, (client, birthdate, paging) =>
        client.Patient.Search({ payload: { birthdate, ...paging } })
      )
  )

/**
 * Every stored Patient with a name starting with a family name word of
 * `queryResources`, searched as {@link searchPractitionersByFamily} searches
 * Practitioners.
 */
const searchPatientsByFamily = (
  queryResources: readonly MatchQuery.ResourceOf<'Patient'>[]
): NameStageSearch =>
  searchUnlessEmpty(
    Array.dedupe(queryResources.flatMap(({ name }) => MatchGrade.familySearchWordsOf(name))),
    (familyWords) =>
      searchAnyOf('Patient', familyWords, (client, words, paging) =>
        client.Patient.Search({ payload: { name: StringSearchParam.anyOf(words), ...paging } })
      )
  )

/**
 * The stored Patients `queryResources` are graded against, each once: those
 * born on one of their birth dates ({@link searchPatientsBornOn}), and those
 * of one of their family names ({@link searchPatientsByFamily}), which finds
 * a Patient when it or the query states no birth date.
 */
const searchPatientsByBirthDateOrFamily = (
  queryResources: readonly MatchQuery.ResourceOf<'Patient'>[]
): NameStageSearch =>
  Effect.all([searchPatientsBornOn(queryResources), searchPatientsByFamily(queryResources)], {
    concurrency: 'unbounded',
  }).pipe(Effect.map((found) => distinctByReference(found.flat())))

/**
 * Every stored Practitioner with a name starting with a family name word of
 * `queryResources` ({@link MatchGrade.familySearchWordsOf}): a `name` search
 * ORing the distinct words (`StringSearchParam.anyOf`), a chunk of them at a
 * time ({@link searchAnyOf}), no given name sent,
 * since every Practitioner grade needs equal family names.
 *
 * @remarks
 * HFS indexes a name's family, each given name and its text as separate
 * values, folded to lower case without accents, and a `name` value finds a
 * resource when any of them starts with it. So `brown` finds the family names
 * "Brown" and "Browning", but not a stored name written only as text ("DR J
 * BROWN"), which the rule could grade: such a resource is not found by the
 * name stage, unless another of its names is.
 */
const searchPractitionersByFamily = (
  queryResources: readonly MatchQuery.ResourceOf<'Practitioner'>[]
): NameStageSearch =>
  searchUnlessEmpty(
    Array.dedupe(queryResources.flatMap(({ name }) => MatchGrade.familySearchWordsOf(name))),
    (familyWords) =>
      searchAnyOf('Practitioner', familyWords, (client, words, paging) =>
        client.Practitioner.Search({ payload: { name: StringSearchParam.anyOf(words), ...paging } })
      )
  )

/**
 * Every {@link NameRuledResourceType}'s {@link NameRule}. A type without a
 * row is matched by identifier only.
 */
const nameRulesByType: {
  readonly [TResourceType in NameRuledResourceType]: NameRule<TResourceType>
} = {
  Patient: {
    searchGradable: searchPatientsByBirthDateOrFamily,
    gradingKeysOf: MatchGrade.patientGradingKeysOf,
    canGrade: MatchGrade.canGradePatient,
    grade: MatchGrade.patientGradeOf,
  },
  Practitioner: {
    searchGradable: searchPractitionersByFamily,
    gradingKeysOf: MatchGrade.practitionerGradingKeysOf,
    canGrade: MatchGrade.canGradePractitioner,
    grade: MatchGrade.practitionerGradeOf,
  },
}

/** Whether `resourceType` is a {@link NameRuledResourceType}: one with a row in the table. */
const isNameRuledResourceType = <TResourceType extends ResourceType.Type>(
  resourceType: TResourceType
): resourceType is TResourceType & NameRuledResourceType =>
  Object.hasOwn(nameRulesByType, resourceType)

/** Whether `resource` is matched by name as well as by identifier: a {@link NameRuledResourceType}'s. */
const isMatchedByName = ({ resourceType }: FhirResource): boolean =>
  isNameRuledResourceType(resourceType)

/** Whether `resource` is of `resourceType`, narrowing it to that type's resource. */
const isOfType =
  <TResourceType extends ResourceType.Type>(resourceType: TResourceType) =>
  <TResource extends FhirResource>(
    resource: TResource
  ): resource is Extract<TResource, { readonly resourceType: TResourceType }> =>
    resource.resourceType === resourceType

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

/**
 * The grade each of `exactMatches` takes as a match: `certain` when it is the
 * only one, `probable` when there are several, since an entity has one
 * record on the server and the store cannot say which of them it is.
 */
const exactMatchGradeOf = (
  exactMatches: Array.NonEmptyReadonlyArray<FhirResourceWithId>
): MatchGrade.Type => (exactMatches.length > 1 ? 'probable' : 'certain')

/** The stored resources of `index` carrying any of `query`'s identifiers, each once. */
const exactMatchesOf = (
  query: MatchQuery.Type,
  index: IdentifierIndex
): readonly FhirResourceWithId[] =>
  pipe(
    query.identifier,
    Array.flatMap((identifier) =>
      Record.get(index, identifierKey(query.resourceType, identifier)).pipe(
        Option.getOrElse(() => [])
      )
    ),
    Array.dedupeWith(sameStoredResource),
    Array.filter(isOfType(query.resourceType))
  )

/**
 * The grade `storedResource` takes as a match of `queryResource` by the rule of
 * `resourceType`; `None` when either is not of that type, or the rule finds
 * no match.
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- one type, not the union, so the row read and the resources narrowed to its type agree
const nameGradeOf = <TResourceType extends NameRuledResourceType>(
  resourceType: TResourceType,
  queryResource: FhirResource,
  storedResource: FhirResource
): Option.Option<MatchGrade.Type> => {
  const isOfRuledType = isOfType(resourceType)
  return isOfRuledType(queryResource) && isOfRuledType(storedResource)
    ? nameRulesByType[resourceType].grade(queryResource, storedResource)
    : Option.none()
}

/**
 * The grade two resources of one import take as matches of each other by
 * their type's rule ({@link nameRulesByType}), neither of them stored yet;
 * `None` when they are of two types, of a type with no rule, or no match.
 */
const nameGradeBetween = (
  first: FhirResource,
  second: FhirResource
): Option.Option<MatchGrade.Type> =>
  isNameRuledResourceType(first.resourceType)
    ? nameGradeOf(first.resourceType, first, second)
    : Option.none()

/** `resource`'s {@link NameRule.gradingKeysOf} by the rule of `resourceType`; none when it is not of that type. */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- one type, not the union, so the row read and the resource narrowed to its type agree
const gradingKeysByRule = <TResourceType extends NameRuledResourceType>(
  resourceType: TResourceType,
  resource: FhirResource
): readonly string[] =>
  isOfType(resourceType)(resource)
    ? nameRulesByType[resourceType].gradingKeysOf(resource).map((key) => `${resourceType} ${key}`)
    : []

/**
 * Texts `resource` shares at least one of with every resource it takes a
 * grade with ({@link nameGradeBetween}), so that a caller with many
 * resources grades those that share one, not every pair; none for a type
 * with no rule.
 */
const gradingKeysOf = (resource: FhirResource): readonly string[] =>
  isNameRuledResourceType(resource.resourceType)
    ? gradingKeysByRule(resource.resourceType, resource)
    : []

/**
 * Whether `queryResource` can grade any stored resource by the rule of
 * `resourceType` ({@link NameRule.canGrade}); `false` when it is not of that
 * type.
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- one type, not the union, so the row read and the resource narrowed to its type agree
const canGradeByName = <TResourceType extends NameRuledResourceType>(
  resourceType: TResourceType,
  queryResource: FhirResource
): boolean =>
  isOfType(resourceType)(queryResource) && nameRulesByType[resourceType].canGrade(queryResource)

/**
 * Whether `query` goes on to the name stage: its type has a rule, it carries
 * a resource that rule can grade by, nothing was found for it by identifier,
 * and more than certain matches were asked for.
 */
const goesToNameStage = (
  query: MatchQuery.Type,
  exactMatches: readonly FhirResourceWithId[],
  options: Options
): boolean => {
  const { resourceType } = query
  return (
    !options.onlyCertainMatches &&
    exactMatches.length === 0 &&
    isNameRuledResourceType(resourceType) &&
    Option.exists(query.resource, (queryResource) => canGradeByName(resourceType, queryResource))
  )
}

/**
 * The stored resources the rule of `resourceType` grades those of
 * `queryResources` of that type against ({@link NameRule.searchGradable}).
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- one type, not the union, so the row read and the resources narrowed to its type agree
const searchGradableOfType = <TResourceType extends NameRuledResourceType>(
  resourceType: TResourceType,
  queryResources: readonly FhirResource[]
): NameStageSearch =>
  nameRulesByType[resourceType].searchGradable(queryResources.filter(isOfType(resourceType)))

/**
 * The stored resources each type of `queries` is graded against, by type: one
 * {@link NameRule.searchGradable} per type, with the resources of every query
 * of the type, the types {@link SEARCH_CONCURRENCY} at a time.
 */
const searchGradableByType = (
  queries: readonly MatchQuery.Type[]
): Effect.Effect<
  HashMap.HashMap<ResourceType.Type, readonly FhirResourceWithId[]>,
  Failure,
  FhirR4ResourcesHttpApiClient
> =>
  Effect.forEach(
    Array.dedupe(queries.map(({ resourceType }) => resourceType).filter(isNameRuledResourceType)),
    (resourceType) =>
      Effect.map(
        searchGradableOfType(
          resourceType,
          Array.filterMap(queries, ({ resource }) => resource)
        ),
        (stored) => [resourceType, stored] as const
      ),
    { concurrency: SEARCH_CONCURRENCY }
  ).pipe(Effect.map(HashMap.fromIterable))

/** The resources of `storedOfType` its type's rule grades as matches of `query`'s resource, best grade first. */
const fuzzyMatchesAmong = (
  query: MatchQuery.Type,
  storedOfType: readonly FhirResourceWithId[]
): readonly GradedMatch[] => {
  const { resourceType } = query
  return Option.match(query.resource, {
    onNone: () => [],
    onSome: (queryResource) =>
      isNameRuledResourceType(resourceType)
        ? pipe(
            Array.filterMap(storedOfType.filter(isOfType(resourceType)), (resource) =>
              nameGradeOf(resourceType, queryResource, resource).pipe(
                Option.map((grade) => ({ resource, grade }))
              )
            ),
            Array.sortWith(({ grade }) => grade, MatchGrade.bestFirst)
          )
        : [],
  })
}

/**
 * The search result of one query: its exact matches if any, else its fuzzy
 * matches if any, else nothing.
 */
const makeSearchResult = (
  exactMatches: readonly FhirResourceWithId[],
  fuzzyMatches: readonly GradedMatch[]
): SearchResult => {
  if (Array.isNonEmptyReadonlyArray(exactMatches)) return ExactMatches({ resources: exactMatches })
  if (Array.isNonEmptyReadonlyArray(fuzzyMatches)) return FuzzyMatches({ matches: fuzzyMatches })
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
      queries.map((query) => exactMatchesOf(query, storedByIdentifier))
    )
  )

/**
 * What each of `queries` matches in the store, as `$match` answers, in two
 * stages: by identifier for every searchable type, then by name for a query
 * of a type with a rule ({@link nameRulesByType}) nothing was found for by
 * identifier.
 *
 * @param queries - The resources to match
 * @param options - `onlyCertainMatches`, as `$match` takes it
 * @returns One search result per query, in the order of `queries`
 *
 * @remarks
 * The identifier stage ({@link searchExactly}) takes one `searchByIdentifiers` per resource type for
 * the whole batch, every qualified identifier of every query of the type in
 * it. A stored resource carrying any of a query's identifiers is one of its
 * exact matches; one exact match is `certain`, each of several is `probable`
 * ({@link exactMatchGradeOf}). A query with no qualified identifier, and a
 * type with no identifier search (`Binary`, `Provenance`), has no exact
 * match and sends nothing.
 *
 * Unless `onlyCertainMatches`, a query that carries its resource, of a type
 * with a rule that can grade by it (a Patient or a Practitioner with a
 * family name), with no exact match goes on to the name stage:
 * its type's row searches the stored resources it can grade against, one
 * search set per type for the whole batch built from every such query of the
 * type (Patients by any of their birth dates or family name words,
 * Practitioners by any of their family name words), and the type's rule grades each found resource against
 * the query's resource, client side; one that grades as no match is dropped,
 * and the rest are its fuzzy matches, best grade first.
 * Only Patient and Practitioner have a rule; any other type is matched by
 * identifier only.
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
    const identifierStage = Array.zipWith(queries, exactMatchesOfEach, (query, exactMatches) => ({
      query,
      exactMatches,
      toNameStage: goesToNameStage(query, exactMatches, options),
    }))
    const storedByType = yield* searchGradableByType(
      identifierStage.filter(({ toNameStage }) => toNameStage).map(({ query }) => query)
    )
    return identifierStage.map(({ query, exactMatches, toNameStage }) =>
      makeSearchResult(
        exactMatches,
        toNameStage
          ? fuzzyMatchesAmong(
              query,
              HashMap.get(storedByType, query.resourceType).pipe(Option.getOrElse(() => []))
            )
          : []
      )
    )
  })

/** The stored resources `searchResult` found exactly, by identifier; none when it found fuzzy matches or nothing. */
const resourcesFoundExactlyByIdentifierOf = (
  searchResult: SearchResult
): readonly FhirResourceWithId[] =>
  $match(searchResult, {
    ExactMatches: ({ resources }) => resources,
    FuzzyMatches: () => [],
    NothingFound: () => [],
  })

/**
 * Every stored resource `searchResult` found, each with its grade: its exact
 * matches in the search's order, each at the grade exact matches take
 * ({@link exactMatchGradeOf}), or its fuzzy matches, best grade first; none
 * for nothing found.
 */
const gradedMatchesOf = (searchResult: SearchResult): readonly GradedMatch[] =>
  $match(searchResult, {
    ExactMatches: ({ resources }) => {
      const grade = exactMatchGradeOf(resources)
      return resources.map((resource) => ({ resource, grade }))
    },
    FuzzyMatches: ({ matches }) => matches,
    NothingFound: () => [],
  })

/** The fuzzy matches of `searchResult`, best grade first; none when it found exact matches or nothing. */
const fuzzyMatchesOf = (searchResult: SearchResult): readonly GradedMatch[] =>
  $match(searchResult, {
    ExactMatches: () => [],
    FuzzyMatches: ({ matches }) => matches,
    NothingFound: () => [],
  })

export {
  ExactMatches,
  FuzzyMatches,
  fuzzyMatchesOf,
  gradedMatchesOf,
  gradingKeysOf,
  isMatchedByName,
  nameGradeBetween,
  search,
  searchExactly,
  NothingFound,
  resourcesFoundExactlyByIdentifierOf,
}
export type { Failure, GradedMatch, Options, SearchResult }
