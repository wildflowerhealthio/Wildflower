import { Array, Match, Option, Order, String as Str } from 'effect'

import { HumanName } from '../data-types/index.ts'
import type { FhirResource } from '../resources/fhir-resource.ts'
import type * as Patient from '../resources/patient/patient.ts'
import type * as Practitioner from '../resources/practitioner/practitioner.ts'
import type { NameAgreement } from './match-basis.ts'

/**
 * How well a stored resource matches a query, graded as FHIR's `$match` grades
 * a candidate (the `match-grade` extension's value set), and what the names
 * of two Patients (born the same day) or two Practitioners agree on
 * (`MatchBasis.NameAgreement`), which a match's basis holds and its grade is
 * read off (`MatchBasis.gradeOf`).
 *
 * @packageDocumentation
 */

/**
 * A candidate's grade: `certain` (the one stored resource carrying any of
 * the query's identifiers, with nothing to tell the two apart), `probable`
 * and `possible` (it agrees with the query, more or less), and
 * `certainly-not`, which the value set holds and nothing here gives.
 */
type Type = 'certain' | 'probable' | 'possible' | 'certainly-not'

const RANK: { readonly [Grade in Type]: number } = {
  certain: 0,
  probable: 1,
  possible: 2,
  'certainly-not': 3,
}

/** Grades best first: `certain`, `probable`, `possible`, `certainly-not`. */
const bestFirst: Order.Order<Type> = Order.mapInput(Order.number, (grade: Type) => RANK[grade])

/**
 * Whether a match of `grade` is presumed to be of the same entity as the
 * query: it is `certain` or `probable`. A presumed match is taken as the
 * same until someone says otherwise; a `possible` one is only offered. In
 * FHIR's match-grade value set these are the grades whose definitions leave
 * additional review optional, where a `possible` match is one to review.
 */
const isPresumedMatch = (grade: Type): boolean => grade === 'certain' || grade === 'probable'

/**
 * A name as two names are compared: its parts as {@link HumanName.partsOf}
 * reads them, each word lower-cased and without diacritics.
 */
interface ComparableName {
  readonly family: string
  readonly given: readonly string[]
}

/** `words` as compared ({@link HumanName.comparableWordOf}), without a word that leaves nothing. */
const comparableWordsOf = (words: readonly string[]): readonly string[] =>
  words.map(HumanName.comparableWordOf).filter(Str.isNonEmpty)

/**
 * `name` as it is compared: its parts ({@link HumanName.partsOf}), each word
 * lower-cased and without diacritics; `None` when no family name is left, so
 * a name without one is not compared.
 */
const comparableNameOf = (name: typeof HumanName.Schema.Type): Option.Option<ComparableName> =>
  HumanName.partsOf(name).pipe(
    Option.map(({ family, given }): ComparableName => ({
      family: comparableWordsOf(family.split(' ')).join(' '),
      given: comparableWordsOf(given),
    })),
    Option.filter(({ family }) => Str.isNonEmpty(family))
  )

/** Every name of `names` that can be compared ({@link comparableNameOf}), in the order of `names`. */
const comparableNamesOf = (
  names: readonly (typeof HumanName.Schema.Type)[]
): readonly ComparableName[] => Array.filterMap(names, comparableNameOf)

/**
 * Whether `word` can find the names it is part of: not a doctor's title, a
 * credential or a generational suffix ({@link HumanName.isTitleCredentialOrSuffix}),
 * and more than one letter once its dots are dropped, so not an initial.
 */
const isSearchableWord = (word: string): boolean =>
  word.replaceAll('.', '').length > 1 && !HumanName.isTitleCredentialOrSuffix(word)

/**
 * The words of the family names of `names`, as {@link comparableNamesOf}
 * reads them (lower-cased, without diacritics), each once, without the words
 * that cannot find a name ({@link isSearchableWord}): what a `name` search
 * for the name candidates of `names` is sent with.
 */
const familySearchWordsOf = (names: readonly (typeof HumanName.Schema.Type)[]): readonly string[] =>
  Array.dedupe(
    comparableNamesOf(names).flatMap(({ family }) => family.split(' ').filter(isSearchableWord))
  )

/** Whether `queryName` has a given name and every one it has is among `storedName`'s. */
const givenNamesCovered = (queryName: ComparableName, storedName: ComparableName): boolean =>
  Array.isNonEmptyReadonlyArray(queryName.given) &&
  queryName.given.every((given) => storedName.given.includes(given))

/** Whether any given name of `queryName` is among `storedName`'s. */
const anyGivenNameShared = (queryName: ComparableName, storedName: ComparableName): boolean =>
  queryName.given.some((given) => storedName.given.includes(given))

/** Whether both names have a first given name and the two start with the same letter. */
const firstInitialsAgree = (queryName: ComparableName, storedName: ComparableName): boolean =>
  Option.zipWith(
    Array.head(queryName.given),
    Array.head(storedName.given),
    (queryGiven, storedGiven) => queryGiven[0] === storedGiven[0]
  ).pipe(Option.getOrElse(() => false))

/**
 * What a patient's name agrees with a stored one on, their birth dates
 * already equal: `family and given` when the family names are equal and the
 * stored name has every given name the query's has (at least one);
 * `family only` when the family names are equal and the given names are not
 * so covered; `given only` when the family names differ and any given name
 * is shared; `None` when they agree on nothing.
 */
const agreementOfPatientNames = (
  queryName: ComparableName,
  storedName: ComparableName
): Option.Option<NameAgreement> =>
  Match.value({
    familyNamesEqual: queryName.family === storedName.family,
    givenNamesCovered: givenNamesCovered(queryName, storedName),
    anyGivenNameShared: anyGivenNameShared(queryName, storedName),
  }).pipe(
    Match.when({ familyNamesEqual: true, givenNamesCovered: true }, () =>
      Option.some<NameAgreement>('family and given')
    ),
    Match.when({ familyNamesEqual: true }, () => Option.some<NameAgreement>('family only')),
    Match.when({ anyGivenNameShared: true }, () => Option.some<NameAgreement>('given only')),
    Match.orElse(() => Option.none())
  )

/**
 * What a practitioner's name agrees with a stored one on: `family and given`
 * when the family names are equal and the stored name has every given name
 * the query's has (at least one); `family only` when the family names are
 * equal and the query has no given name ("Dr. Smith"), or the first given
 * names share their initial (`J` and `Jonathan`); `None` when they agree on
 * nothing.
 */
const agreementOfPractitionerNames = (
  queryName: ComparableName,
  storedName: ComparableName
): Option.Option<NameAgreement> =>
  Match.value({
    familyNamesEqual: queryName.family === storedName.family,
    givenNamesCovered: givenNamesCovered(queryName, storedName),
    queryHasNoGivenName: Array.isEmptyReadonlyArray(queryName.given),
    firstInitialsAgree: firstInitialsAgree(queryName, storedName),
  }).pipe(
    Match.when({ familyNamesEqual: false }, () => Option.none()),
    Match.when({ givenNamesCovered: true }, () => Option.some<NameAgreement>('family and given')),
    Match.when({ queryHasNoGivenName: true }, () => Option.some<NameAgreement>('family only')),
    Match.when({ firstInitialsAgree: true }, () => Option.some<NameAgreement>('family only')),
    Match.orElse(() => Option.none())
  )

const NAME_AGREEMENT_RANK: { readonly [Agreement in NameAgreement]: number } = {
  'family and given': 0,
  'family only': 1,
  'given only': 2,
}

/** Name agreements, the one that says most first: family and given names, the family name only, a given name only. */
const mostAgreementFirst: Order.Order<NameAgreement> = Order.mapInput(
  Order.number,
  (nameAgreement: NameAgreement) => NAME_AGREEMENT_RANK[nameAgreement]
)

/** The most any name of `queryNames` agrees with any of `storedNames` on by `agreementOfNames` ({@link mostAgreementFirst}). */
const mostNameAgreement = (
  queryNames: readonly (typeof HumanName.Schema.Type)[],
  storedNames: readonly (typeof HumanName.Schema.Type)[],
  agreementOfNames: (
    queryName: ComparableName,
    storedName: ComparableName
  ) => Option.Option<NameAgreement>
): Option.Option<NameAgreement> => {
  const comparableStoredNames = comparableNamesOf(storedNames)
  const agreements = comparableNamesOf(queryNames).flatMap((queryName) =>
    Array.filterMap(comparableStoredNames, (storedName) => agreementOfNames(queryName, storedName))
  )
  return Array.isNonEmptyReadonlyArray(agreements)
    ? Option.some(Array.min(agreements, mostAgreementFirst))
    : Option.none()
}

/**
 * Whether the Patient `query` can be compared by name with any stored
 * Patient ({@link nameAgreementOfPatients}): it states a birth date and has
 * a name with a family name.
 */
const canComparePatientByName = (query: Patient.Type): boolean =>
  query.birthDate !== null && Array.isNonEmptyReadonlyArray(comparableNamesOf(query.name))

/**
 * Whether the Practitioner `query` can be compared by name with any stored
 * Practitioner ({@link nameAgreementOfPractitioners}): it has a name with a
 * family name.
 */
const canComparePractitionerByName = (query: Practitioner.Type): boolean =>
  Array.isNonEmptyReadonlyArray(comparableNamesOf(query.name))

/**
 * What the names of the stored Patient `stored` agree with `query`'s on
 * ({@link agreementOfPatientNames}) when both state the same birth date;
 * `None` when they do not, or the names agree on nothing.
 *
 * @remarks
 * Names compare as {@link comparableNameOf} reads them, any name of the
 * query against any name of the stored resource, the most agreement winning
 * ({@link mostAgreementFirst}). The comparison is exact once normalised: no
 * phonetic or fuzzy matching.
 */
const nameAgreementOfPatients = (
  query: Patient.Type,
  stored: Patient.Type
): Option.Option<NameAgreement> =>
  query.birthDate !== null && query.birthDate === stored.birthDate
    ? mostNameAgreement(query.name, stored.name, agreementOfPatientNames)
    : Option.none()

/**
 * What the names of the stored Practitioner `stored` agree with `query`'s on
 * ({@link agreementOfPractitionerNames}); `None` when they agree on nothing.
 * Names compare as {@link nameAgreementOfPatients}' do.
 */
const nameAgreementOfPractitioners = (
  query: Practitioner.Type,
  stored: Practitioner.Type
): Option.Option<NameAgreement> =>
  mostNameAgreement(query.name, stored.name, agreementOfPractitionerNames)

/**
 * Whether `first` and `second` are two Patients born on different days: both
 * state a birth date, and the two differ. One that states none is born on
 * no day known to differ.
 */
const arePatientsBornOnDifferentDays = (first: FhirResource, second: FhirResource): boolean =>
  first.resourceType === 'Patient' &&
  second.resourceType === 'Patient' &&
  first.birthDate !== null &&
  second.birthDate !== null &&
  first.birthDate !== second.birthDate

export {
  arePatientsBornOnDifferentDays,
  bestFirst,
  canComparePatientByName,
  canComparePractitionerByName,
  comparableNamesOf,
  familySearchWordsOf,
  isPresumedMatch,
  nameAgreementOfPatients,
  nameAgreementOfPractitioners,
}
export type { ComparableName, Type }
