/**
 * The name-matching rules: which resource types are matched by name as well
 * as by identifier, and for each, which stored resources are worth comparing
 * with a query's resource and what their names agree on. One row per type;
 * a type gains name matching by gaining a row.
 *
 * @packageDocumentation
 */
import { Array, Effect, Option, pipe, Schema } from 'effect'

import { type FhirResourceWithId } from '../resources/fhir-resource-with-id.ts'
import { type FhirResource, isOfResourceType } from '../resources/fhir-resource.ts'
import type * as ResourceType from '../resources/resource-type.ts'
import * as DateSearchParam from '../resources/search/date-search-param.ts'
import * as StringSearchParam from '../resources/search/string-search-param.ts'
import type { FhirR4ResourcesHttpApiClient } from './fhir-r4-resources-http-api-client.ts'
import type { NameAgreement } from './match-basis.ts'
import type * as MatchQuery from './match-query.ts'
import {
  canComparePatientByName,
  canComparePractitionerByName,
  familySearchWordsOf,
  nameAgreementOfPatients,
  nameAgreementOfPractitioners,
} from './name-agreement.ts'
import { searchAnyOf, type SearchFailure } from './search-by-type.ts'
import type {
  MatchWithoutResource,
  NextLinkWithoutCursor,
  PageTokenRepeated,
} from './search-pages.ts'

/** Every resource type matched by name as well as by identifier: one with a row in {@link nameMatchingRulesByType}. */
type ResourceTypeMatchedByName = 'Patient' | 'Practitioner'

/**
 * A search for name candidates: the stored resources of one type worth
 * comparing by name with some queries' resources. A failed search fails it.
 */
type NameCandidateSearch = Effect.Effect<
  readonly FhirResourceWithId[],
  SearchFailure | MatchWithoutResource | PageTokenRepeated | NextLinkWithoutCursor,
  FhirR4ResourcesHttpApiClient
>

/**
 * How one resource type is matched by name. Each part takes any resource
 * and answers for its own type alone ({@link makeNameMatchingRule}).
 */
interface NameMatchingRule {
  /**
   * The name candidates of `queryResources`: every stored resource whose
   * names agree with any of theirs on anything, and others, whose names
   * agree on nothing. Nothing is sent when no query resource of the rule's
   * type gives a value to search by.
   */
  readonly searchNameCandidates: (queryResources: readonly FhirResource[]) => NameCandidateSearch
  /** Whether `queryResource` says enough to be compared by name with any stored resource: when not, nothing is fetched for it. `false` for one of another type. */
  readonly canCompareByName: (queryResource: FhirResource) => boolean
  /** What the names of `storedResource` agree with `queryResource`'s on; `None` when they agree on nothing, or either is of another type. */
  readonly nameAgreement: (
    queryResource: FhirResource,
    storedResource: FhirResource
  ) => Option.Option<NameAgreement>
}

/** The parts of a {@link NameMatchingRule} as written for resources of `TResourceType` alone. */
interface NameMatchingRuleOfType<TResourceType extends ResourceTypeMatchedByName> {
  readonly searchNameCandidates: (
    queryResources: readonly MatchQuery.ResourceOf<TResourceType>[]
  ) => NameCandidateSearch
  readonly canCompareByName: (queryResource: MatchQuery.ResourceOf<TResourceType>) => boolean
  readonly nameAgreement: (
    queryResource: MatchQuery.ResourceOf<TResourceType>,
    storedResource: MatchQuery.ResourceOf<TResourceType>
  ) => Option.Option<NameAgreement>
}

/**
 * The name-matching rule of `resourceType`, from its parts as written for
 * that type's resources: each part is handed only resources of that type,
 * and answers nothing for any other.
 */
const makeNameMatchingRule = <TResourceType extends ResourceTypeMatchedByName>(
  resourceType: TResourceType,
  ruleOfType: NameMatchingRuleOfType<TResourceType>
): NameMatchingRule => {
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
  }
}

/**
 * `values` searched by `search` ({@link searchAnyOf}), or nothing sent and
 * nothing found when there are none.
 */
const searchUnlessEmpty = <Value>(
  values: readonly Value[],
  search: (values: Array.NonEmptyReadonlyArray<Value>) => NameCandidateSearch
): NameCandidateSearch =>
  Array.isNonEmptyReadonlyArray(values) ? search(values) : Effect.succeed([])

/**
 * Every stored Patient born on a birth date of `queryResources`: a
 * `birthdate` search ORing the distinct dates (`DateSearchParam.AnyOf`), a
 * chunk of them at a time ({@link searchAnyOf}), no name sent. Two Patients'
 * names are compared only when their birth dates are equal, so this finds
 * every stored Patient whose names can agree, however they are written.
 */
const searchPatientsBornOn = (
  queryResources: readonly MatchQuery.ResourceOf<'Patient'>[]
): NameCandidateSearch =>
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
 * Every stored Practitioner with a name starting with a family name word of
 * `queryResources` (`familySearchWordsOf`): a `name` search
 * ORing the distinct words (`StringSearchParam.anyOf`), a chunk of them at a
 * time ({@link searchAnyOf}), no given name sent, since two Practitioners'
 * names agree on nothing unless their family names are equal.
 *
 * @remarks
 * HFS indexes a name's family, each given name and its text as separate
 * values, folded to lower case without accents, and a `name` value finds a
 * resource when any of them starts with it. So `brown` finds the family names
 * "Brown" and "Browning", but not a stored name written only as text ("DR J
 * BROWN"), which the rule could compare: such a resource is no name
 * candidate, unless another of its names is found.
 */
const searchPractitionersByFamily = (
  queryResources: readonly MatchQuery.ResourceOf<'Practitioner'>[]
): NameCandidateSearch =>
  searchUnlessEmpty(
    Array.dedupe(queryResources.flatMap(({ name }) => familySearchWordsOf(name))),
    (familyWords) =>
      searchAnyOf('Practitioner', familyWords, (client, words, paging) =>
        client.Practitioner.Search({
          payload: { name: StringSearchParam.anyOf(words), ...paging },
        })
      )
  )

/**
 * Every {@link ResourceTypeMatchedByName}'s {@link NameMatchingRule}. A type
 * without a row is matched by identifier only.
 */
const nameMatchingRulesByType: {
  readonly [TResourceType in ResourceTypeMatchedByName]: NameMatchingRule
} = {
  Patient: makeNameMatchingRule('Patient', {
    searchNameCandidates: searchPatientsBornOn,
    canCompareByName: canComparePatientByName,
    nameAgreement: nameAgreementOfPatients,
  }),
  Practitioner: makeNameMatchingRule('Practitioner', {
    searchNameCandidates: searchPractitionersByFamily,
    canCompareByName: canComparePractitionerByName,
    nameAgreement: nameAgreementOfPractitioners,
  }),
}

/** Whether `resourceType` is matched by name: it has a row in {@link nameMatchingRulesByType}. */
const isMatchedByName = <TResourceType extends ResourceType.Type>(
  resourceType: TResourceType
): resourceType is TResourceType & ResourceTypeMatchedByName =>
  Object.hasOwn(nameMatchingRulesByType, resourceType)

/** The name-matching rule of `resource`'s type; `None` for a type matched by identifier only. */
const nameMatchingRuleOf = (resource: FhirResource): Option.Option<NameMatchingRule> => {
  const { resourceType } = resource
  return isMatchedByName(resourceType)
    ? Option.some(nameMatchingRulesByType[resourceType])
    : Option.none()
}

/**
 * Whether `queryResource` says enough to be compared by name with any stored
 * resource, by its type's rule ({@link NameMatchingRule.canCompareByName}):
 * a Patient with a birth date and a family name, a Practitioner with a
 * family name. `false` for a type matched by identifier only.
 */
const canCompareByName = (queryResource: FhirResource): boolean =>
  Option.exists(nameMatchingRuleOf(queryResource), (rule) => rule.canCompareByName(queryResource))

/**
 * What the names of `storedResource` agree with `queryResource`'s on, by the
 * rule of `queryResource`'s type ({@link NameMatchingRule.nameAgreement});
 * `None` when its type is matched by identifier only, `storedResource` is of
 * another type, or the names agree on nothing.
 */
const nameAgreementBetween = (
  queryResource: FhirResource,
  storedResource: FhirResource
): Option.Option<NameAgreement> =>
  Option.flatMap(nameMatchingRuleOf(queryResource), (rule) =>
    rule.nameAgreement(queryResource, storedResource)
  )

/**
 * The name candidates of those of `queryResources` of `resourceType`, by its
 * rule ({@link NameMatchingRule.searchNameCandidates}).
 */
const searchNameCandidatesOfType = (
  resourceType: ResourceTypeMatchedByName,
  queryResources: readonly FhirResource[]
): NameCandidateSearch => nameMatchingRulesByType[resourceType].searchNameCandidates(queryResources)

export { canCompareByName, isMatchedByName, nameAgreementBetween, searchNameCandidatesOfType }
export type { ResourceTypeMatchedByName }
