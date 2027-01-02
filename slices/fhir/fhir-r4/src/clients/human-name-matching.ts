/**
 * Matching by human name: which resource types are matched by name as well
 * as by identifier, and for each, which stored resources are worth comparing
 * with a query's resource and what their names agree on. One row per type;
 * a type gains name matching by gaining a row.
 *
 * @packageDocumentation
 */
import { Array, Effect, Option, pipe, Schema } from 'effect'

import { HumanName, HumanNameAgreement } from '../data-types/index.ts'
import { type FhirResourceWithId, sameStoredResource } from '../resources/fhir-resource-with-id.ts'
import { type FhirResource, isOfResourceType } from '../resources/fhir-resource.ts'
import * as Patient from '../resources/patient/patient.ts'
import * as Practitioner from '../resources/practitioner/practitioner.ts'
import type * as ResourceType from '../resources/resource-type.ts'
import * as DateSearchParam from '../resources/search/date-search-param.ts'
import * as StringSearchParam from '../resources/search/string-search-param.ts'
import type { FhirR4ResourcesHttpApiClient } from './fhir-r4-resources-http-api-client.ts'
import type * as MatchQuery from './match-query.ts'
import { searchAnyOf, type SearchFailure } from './search-by-type.ts'
import type {
  MatchWithoutResource,
  NextLinkWithoutCursor,
  PageTokenRepeated,
} from './search-pages.ts'

/** Every resource type matched by name as well as by identifier: one with a row in {@link rulesByType}. */
type MatchedResourceType = 'Patient' | 'Practitioner'

/**
 * A search for name candidates: the stored resources of one type worth
 * comparing by name with some queries' resources. A failed search fails it.
 */
type NameCandidateSearchEffect = Effect.Effect<
  readonly FhirResourceWithId[],
  SearchFailure | MatchWithoutResource | PageTokenRepeated | NextLinkWithoutCursor,
  FhirR4ResourcesHttpApiClient
>

/**
 * How one resource type is matched by name. Each part takes any resource
 * and answers for its own type alone ({@link makeRule}).
 */
interface Rule {
  /**
   * The name candidates of `queryResources`: every stored resource whose
   * names agree with any of theirs on anything, but for one only its `text`
   * would find ({@link searchByFamily}), and others, whose names agree on
   * nothing. Nothing is sent when no query resource of the rule's
   * type gives a value to search by.
   */
  readonly searchNameCandidates: (
    queryResources: readonly FhirResource[]
  ) => NameCandidateSearchEffect
  /** Whether `queryResource` says enough to be compared by name with any stored resource: when not, nothing is fetched for it. `false` for one of another type. */
  readonly canCompareByName: (queryResource: FhirResource) => boolean
  /** What the names of `storedResource` agree with `queryResource`'s on; `None` when they agree on nothing, or either is of another type. */
  readonly nameAgreement: (
    queryResource: FhirResource,
    storedResource: FhirResource
  ) => Option.Option<HumanNameAgreement.Type>
  /**
   * The keys the name candidates of `resource` are looked up by in a list of
   * resources, as {@link searchNameCandidates} searches for them in the
   * store: two resources of the type whose names agree on anything share
   * one, so only those that share one are worth comparing. None for one of
   * another type.
   */
  readonly candidateLookupKeysOf: (resource: FhirResource) => readonly string[]
}

/** The parts of a {@link Rule} as written for resources of `TResourceType` alone. */
interface RuleOfType<TResourceType extends MatchedResourceType> {
  readonly searchNameCandidates: (
    queryResources: readonly MatchQuery.ResourceOf<TResourceType>[]
  ) => NameCandidateSearchEffect
  readonly canCompareByName: (queryResource: MatchQuery.ResourceOf<TResourceType>) => boolean
  readonly nameAgreement: (
    queryResource: MatchQuery.ResourceOf<TResourceType>,
    storedResource: MatchQuery.ResourceOf<TResourceType>
  ) => Option.Option<HumanNameAgreement.Type>
  readonly candidateLookupKeysOf: (
    resource: MatchQuery.ResourceOf<TResourceType>
  ) => readonly string[]
}

/**
 * The name-matching rule of `resourceType`, from its parts as written for
 * that type's resources: each part is handed only resources of that type,
 * and answers nothing for any other.
 */
const makeRule = <TResourceType extends MatchedResourceType>(
  resourceType: TResourceType,
  ruleOfType: RuleOfType<TResourceType>
): Rule => {
  const isOfRuledType = isOfResourceType(resourceType)
  return {
    searchNameCandidates: (queryResources) =>
      ruleOfType.searchNameCandidates(queryResources.filter(isOfRuledType)),
    canCompareByName: (queryResource) =>
      isOfRuledType(queryResource) && ruleOfType.canCompareByName(queryResource),
    nameAgreement: (queryResource, storedResource) =>
      isOfRuledType(queryResource) && isOfRuledType(storedResource)
        ? ruleOfType.nameAgreement(queryResource, storedResource)
        : Option.none(),
    candidateLookupKeysOf: (resource) =>
      isOfRuledType(resource) ? ruleOfType.candidateLookupKeysOf(resource) : [],
  }
}

/** The birth dates `queryResources` state, each once, as a `birthdate` search takes one. */
const birthDatesToSearchBy = (
  queryResources: readonly MatchQuery.ResourceOf<'Patient'>[]
): readonly DateSearchParam.Type[] =>
  pipe(
    queryResources,
    Array.filterMap(({ birthDate }) => Option.fromNullable(birthDate)),
    Array.dedupe,
    Array.filterMap((birthDate) => Schema.decodeOption(DateSearchParam.Schema)(birthDate))
  )

/**
 * Every stored Patient born on a birth date of `queryResources`
 * ({@link birthDatesToSearchBy}): a `birthdate` search ORing the dates
 * (`DateSearchParam.AnyOf`), a chunk of them at a time ({@link searchAnyOf}),
 * no name sent; nothing sent when none states a birth date. It finds every
 * stored Patient born on one of their days, however their names are written.
 */
const searchPatientsBornOn = (
  queryResources: readonly MatchQuery.ResourceOf<'Patient'>[]
): NameCandidateSearchEffect =>
  Array.match(birthDatesToSearchBy(queryResources), {
    onEmpty: (): NameCandidateSearchEffect => Effect.succeed([]),
    onNonEmpty: (birthDates) =>
      searchAnyOf('Patient', birthDates, (client, birthdate, paging) =>
        client.Patient.Search({ payload: { birthdate, ...paging } })
      ),
  })

/** The words of the family names of `queryResources` that can find them in a `name` search (`HumanName.familySearchWordsOf`), each once. */
const familyWordsToSearchBy = (
  queryResources: readonly MatchQuery.ResourceOf<MatchedResourceType>[]
): readonly string[] =>
  Array.dedupe(queryResources.flatMap(({ name }) => HumanName.familySearchWordsOf(name)))

/**
 * Every stored resource of `resourceType` with a name starting with a family
 * name word of `queryResources` ({@link familyWordsToSearchBy}): a `name`
 * search ORing the words (`StringSearchParam.anyOf`), a chunk of them at a
 * time ({@link searchAnyOf}), no given name sent; nothing sent when there is
 * no such word.
 *
 * @remarks
 * HFS indexes a name's family, each given name and its text as separate
 * values, folded to lower case without accents, and a `name` value finds a
 * resource when any of them starts with it. So `brown` finds the family names
 * "Brown" and "Browning", but not a stored name written only as text ("DR J
 * BROWN"), which the rule could compare: such a resource is no name
 * candidate, unless another of its names, or its birth date, is found.
 */
const searchByFamily = (
  resourceType: MatchedResourceType,
  queryResources: readonly MatchQuery.ResourceOf<MatchedResourceType>[]
): NameCandidateSearchEffect =>
  Array.match(familyWordsToSearchBy(queryResources), {
    onEmpty: (): NameCandidateSearchEffect => Effect.succeed([]),
    onNonEmpty: (familyWords) =>
      searchAnyOf(resourceType, familyWords, (client, words, paging) =>
        client[resourceType].Search({
          payload: { name: StringSearchParam.anyOf(words), ...paging },
        })
      ),
  })

/** The stored Patients worth comparing with `queryResources`: born on one of their days ({@link searchPatientsBornOn}) or of one of their families ({@link searchByFamily}), each once. */
const searchPatientsBornOnOrOfFamily = (
  queryResources: readonly MatchQuery.ResourceOf<'Patient'>[]
): NameCandidateSearchEffect =>
  Effect.map(
    Effect.all([searchPatientsBornOn(queryResources), searchByFamily('Patient', queryResources)]),
    (found) => Array.dedupeWith(found.flat(), sameStoredResource)
  )

/**
 * What the names of the stored Patient `stored` agree with `query`'s on, by
 * their birth dates:
 *
 * - born on the same day (`Patient.areBornOnSameDay`): whatever they agree
 *   on (`Patient.nameAgreementBetween`);
 * - born on different days: `None`;
 * - either states no birth date: `FamilyAndGivenUndated` when they agree on
 *   both, whichever of the two states more given names, else `None`. Less
 *   than both names, with no birth date, is too common to offer.
 */
const nameAgreementOfPatients = (
  query: MatchQuery.ResourceOf<'Patient'>,
  stored: MatchQuery.ResourceOf<'Patient'>
): Option.Option<HumanNameAgreement.Type> => {
  if (Patient.areBornOnSameDay(query, stored)) return Patient.nameAgreementBetween(query, stored)
  if (Patient.areBornOnDifferentDays(query, stored)) return Option.none()
  const agreeOnBothNames = [
    Patient.nameAgreementBetween(query, stored),
    Patient.nameAgreementBetween(stored, query),
  ].some(Option.exists(HumanNameAgreement.$is('FamilyAndGiven')))
  return agreeOnBothNames ? Option.some(HumanNameAgreement.FamilyAndGivenUndated()) : Option.none()
}

/** The family names of `resource`'s names that can be compared, as they compare (`HumanName.comparablesOf`). */
const comparableFamilyNamesOf = ({
  name,
}: MatchQuery.ResourceOf<MatchedResourceType>): readonly string[] =>
  HumanName.comparablesOf(name).map(({ family }) => family)

/**
 * Every {@link MatchedResourceType}'s {@link Rule}. A type
 * without a row is matched by identifier only.
 */
const rulesByType: {
  readonly [TResourceType in MatchedResourceType]: Rule
} = {
  Patient: makeRule('Patient', {
    searchNameCandidates: searchPatientsBornOnOrOfFamily,
    canCompareByName: ({ name }) => HumanName.hasComparable(name),
    nameAgreement: nameAgreementOfPatients,
    // Patients of different families agree only when born on the same day.
    candidateLookupKeysOf: (patient) => [
      ...Option.toArray(Option.fromNullable(patient.birthDate)),
      ...comparableFamilyNamesOf(patient),
    ],
  }),
  Practitioner: makeRule('Practitioner', {
    searchNameCandidates: (queryResources) => searchByFamily('Practitioner', queryResources),
    canCompareByName: ({ name }) => HumanName.hasComparable(name),
    nameAgreement: Practitioner.nameAgreementBetween,
    // Practitioners agree on nothing unless their family names share a word.
    candidateLookupKeysOf: (practitioner) =>
      Array.dedupe([
        ...comparableFamilyNamesOf(practitioner),
        ...HumanName.familySearchWordsOf(practitioner.name),
      ]),
  }),
}

/** Whether `resourceType` is matched by name: it has a row in {@link rulesByType}. */
const isMatchedResourceType = <TResourceType extends ResourceType.Type>(
  resourceType: TResourceType
): resourceType is TResourceType & MatchedResourceType => Object.hasOwn(rulesByType, resourceType)

/** The name-matching rule of `resource`'s type; `None` for a type matched by identifier only. */
const nameMatchingRuleOf = (resource: FhirResource): Option.Option<Rule> => {
  const { resourceType } = resource
  return isMatchedResourceType(resourceType)
    ? Option.some(rulesByType[resourceType])
    : Option.none()
}

/**
 * Whether `queryResource` says enough to be compared by name with any stored
 * resource, by its type's rule ({@link Rule.canCompareByName}): a Patient
 * or a Practitioner with a family name.
 * `false` for a type matched by identifier only.
 */
const canCompare = (queryResource: FhirResource): boolean =>
  Option.exists(nameMatchingRuleOf(queryResource), (rule) => rule.canCompareByName(queryResource))

/**
 * What the names of `storedResource` agree with `queryResource`'s on, by the
 * rule of `queryResource`'s type ({@link Rule.nameAgreement}); `None` when
 * its type is matched by identifier only, `storedResource` is of another
 * type, or the names agree on nothing.
 */
const agreementBetween = (
  queryResource: FhirResource,
  storedResource: FhirResource
): Option.Option<HumanNameAgreement.Type> =>
  Option.flatMap(nameMatchingRuleOf(queryResource), (rule) =>
    rule.nameAgreement(queryResource, storedResource)
  )

/**
 * What the names of `first` and `second` agree on when neither is a query
 * and neither is stored: each is taken as the query in turn
 * ({@link agreementBetween}), and the most agreement found stands. `None`
 * when they agree on nothing either way.
 *
 * @remarks
 * {@link agreementBetween} can answer differently when its two resources are
 * swapped: it asks whether the stored name has every given name of the
 * query's. Take two Patients born on the same day. "Tyra Belle Banks" has
 * every one of "Tyra Banks", so they agree on family and given names; "Tyra
 * Banks" lacks "Belle", so the other way round they agree on the family name
 * only. Here the answer is family and given names, whichever of the two is
 * `first`.
 */
const agreementEitherWay = (
  first: FhirResource,
  second: FhirResource
): Option.Option<HumanNameAgreement.Type> => {
  const agreementWithFirstAsQuery = agreementBetween(first, second)
  const agreementWithSecondAsQuery = agreementBetween(second, first)
  return HumanNameAgreement.mostAgreementOf(
    Array.getSomes([agreementWithFirstAsQuery, agreementWithSecondAsQuery])
  )
}

/**
 * The keys the name candidates of `resource` are looked up by in a list of
 * resources, by its type's rule ({@link Rule.candidateLookupKeysOf}); none
 * for a type matched by identifier only.
 */
const candidateLookupKeysOf = (resource: FhirResource): readonly string[] =>
  nameMatchingRuleOf(resource).pipe(
    Option.map((rule) => rule.candidateLookupKeysOf(resource)),
    Option.getOrElse(() => [])
  )

/**
 * The name candidates of those of `queryResources` of `resourceType`, by its
 * rule ({@link Rule.searchNameCandidates}).
 */
const searchCandidatesOfType = (
  resourceType: MatchedResourceType,
  queryResources: readonly FhirResource[]
): NameCandidateSearchEffect => rulesByType[resourceType].searchNameCandidates(queryResources)

export {
  agreementBetween,
  agreementEitherWay,
  canCompare,
  isMatchedResourceType,
  candidateLookupKeysOf,
  searchCandidatesOfType,
}
export type { MatchedResourceType }
