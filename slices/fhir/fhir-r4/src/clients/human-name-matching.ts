/**
 * Matching by human name: which resource types are matched by name as well
 * as by identifier, and for each, which stored resources are worth comparing
 * with a query's resource and what their names agree on. One row per type;
 * a type gains name matching by gaining a row.
 *
 * @packageDocumentation
 */
import { Array, Effect, Option, pipe, Schema } from 'effect'

import type { HumanNameAgreement } from '../data-types/index.ts'
import { HumanName } from '../data-types/index.ts'
import { type FhirResourceWithId } from '../resources/fhir-resource-with-id.ts'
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
   * names agree with any of theirs on anything, and others, whose names
   * agree on nothing. Nothing is sent when no query resource of the rule's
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
   * SKETCH (#1470). Whether the two each state a name that can be compared
   * and no name of one could be the other's: "Tyra Banks" and "Nadia Banks"
   * are at odds, though they share a part. That is evidence that they are
   * different entities (`EvidenceOfDifferentEntities.NamesAtOdds`). `false` when
   * either states no such name, or is of another type.
   *
   * - Patients: no name of one has the family name of a name of the other
   *   and given names that one of the two covers the other's with. An
   *   initial covers nothing: twins can share one.
   * - Practitioners: their names agree on nothing ({@link Rule.nameAgreement}).
   *   A family name with an initial, or alone, is a name in common: doctors
   *   are often printed so.
   *
   * @remarks
   * Not read off `nameAgreement`: that is `None` also when there was
   * nothing to compare, and `FamilyOnly` for Tyra and Nadia Banks.
   */
  readonly areNamesAtOdds: (first: FhirResource, second: FhirResource) => boolean
  /**
   * SKETCH (#1470). The keys `resource` is compared by name under: two
   * resources of the type that share none agree on nothing, so a batch
   * compares only those that share one (`matchingPairsAmong`).
   * What {@link Rule.searchNameCandidates} is to the store, this is to a
   * batch. For a Patient: its whole birth date, and each folded family name
   * word (`HumanName.familySearchWordsOf`). For a Practitioner: each folded
   * family name word.
   */
  readonly nameComparisonKeysOf: (resource: FhirResource) => readonly string[]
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
 * no name sent; nothing sent when none states a birth date. Two Patients'
 * names are compared only when their birth dates are equal, so this finds
 * every stored Patient whose names can agree, however they are written.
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
  queryResources: readonly MatchQuery.ResourceOf<'Practitioner'>[]
): readonly string[] =>
  Array.dedupe(queryResources.flatMap(({ name }) => HumanName.familySearchWordsOf(name)))

/**
 * Every stored Practitioner with a name starting with a family name word of
 * `queryResources` ({@link familyWordsToSearchBy}): a `name` search ORing the
 * words (`StringSearchParam.anyOf`), a chunk of them at a time
 * ({@link searchAnyOf}), no given name sent, since two Practitioners' names
 * agree on nothing unless their family names are equal; nothing sent when
 * there is no such word.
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
): NameCandidateSearchEffect =>
  Array.match(familyWordsToSearchBy(queryResources), {
    onEmpty: (): NameCandidateSearchEffect => Effect.succeed([]),
    onNonEmpty: (familyWords) =>
      searchAnyOf('Practitioner', familyWords, (client, words, paging) =>
        client.Practitioner.Search({
          payload: { name: StringSearchParam.anyOf(words), ...paging },
        })
      ),
  })

/**
 * Whether the Patient `query` can be compared by name and birth date with
 * any stored Patient: it states a birth date and has a name with a family
 * name (`HumanName.hasComparable`).
 *
 * @remarks
 * Two Patients' names are compared only when they are born the same day
 * ({@link nameAgreementOfPatientsBornOnSameDay}): a name alone is too
 * common to match two people on. So a Patient who states no birth date
 * agrees with no stored Patient, and nothing is fetched for her.
 */
const canComparePatientByNameAndBirthDate = (query: MatchQuery.ResourceOf<'Patient'>): boolean =>
  query.birthDate !== null && HumanName.hasComparable(query.name)

/**
 * What the names of the stored Patient `stored` agree with `query`'s on
 * (`Patient.nameAgreementBetween`) when the two are born on the same day
 * (`Patient.areBornOnSameDay`); `None` when they are not, or the names
 * agree on nothing.
 */
const nameAgreementOfPatientsBornOnSameDay = (
  query: MatchQuery.ResourceOf<'Patient'>,
  stored: MatchQuery.ResourceOf<'Patient'>
): Option.Option<HumanNameAgreement.Type> =>
  Patient.areBornOnSameDay(query, stored)
    ? Patient.nameAgreementBetween(query, stored)
    : Option.none()

// SKETCH (#1470, #1567). The Patient row, in the three parts above:
//
// - Two Patients are compared by name unless they are born on different
//   days: also when either states no whole birth date. A partial birth date
//   is kept as written and reads as none here (`Patient.wholeBirthDateOf`,
//   which is the birth date when there is one until #2072).
// - With no whole birth date on one side they match only on
//   `FamilyAndGiven`, and the match says so
//   (`MatchBasis.ByNameOnly.onePatientStatesNoWholeBirthDate`), which grades
//   it `possible`. A family name alone, with no birth date, is no match.
// - A Patient is searched for by family name as well as by birth date, so a
//   stored Patient with no birth date, and a query with none, are found.
//
// The Practitioner row keeps its three parts as they are. Both rows gain
// `areNamesAtOdds` and `nameComparisonKeysOf`.

/**
 * Every {@link MatchedResourceType}'s {@link Rule}. A type
 * without a row is matched by identifier only.
 */
const rulesByType: {
  readonly [TResourceType in MatchedResourceType]: Rule
} = {
  Patient: makeRule('Patient', {
    searchNameCandidates: searchPatientsBornOn,
    canCompareByName: canComparePatientByNameAndBirthDate,
    nameAgreement: nameAgreementOfPatientsBornOnSameDay,
  }),
  Practitioner: makeRule('Practitioner', {
    searchNameCandidates: searchPractitionersByFamily,
    canCompareByName: ({ name }) => HumanName.hasComparable(name),
    nameAgreement: Practitioner.nameAgreementBetween,
  }),
}

/** Whether `resourceType` is matched by name: it has a row in {@link rulesByType}. */
const isMatchedResourceType = <TResourceType extends ResourceType.Type>(
  resourceType: TResourceType
): resourceType is TResourceType & MatchedResourceType => Object.hasOwn(rulesByType, resourceType)

/** The name-matching rule of `resource`'s type; `None` for a type matched by identifier only. */
const ruleOf = (resource: FhirResource): Option.Option<Rule> => {
  const { resourceType } = resource
  return isMatchedResourceType(resourceType)
    ? Option.some(rulesByType[resourceType])
    : Option.none()
}

/**
 * Whether `queryResource` says enough to be compared by name with any stored
 * resource, by its type's rule ({@link Rule.canCompareByName}): a Patient
 * with a birth date and a family name, a Practitioner with a family name.
 * `false` for a type matched by identifier only.
 */
const canCompare = (queryResource: FhirResource): boolean =>
  Option.exists(ruleOf(queryResource), (rule) => rule.canCompareByName(queryResource))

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
  Option.flatMap(ruleOf(queryResource), (rule) => rule.nameAgreement(queryResource, storedResource))

/**
 * The name candidates of those of `queryResources` of `resourceType`, by its
 * rule ({@link Rule.searchNameCandidates}).
 */
const searchCandidatesOfType = (
  resourceType: MatchedResourceType,
  queryResources: readonly FhirResource[]
): NameCandidateSearchEffect => rulesByType[resourceType].searchNameCandidates(queryResources)

export { agreementBetween, canCompare, isMatchedResourceType, searchCandidatesOfType }
export type { MatchedResourceType }
