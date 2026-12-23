import { Array, Match, Option, Order, String as Str } from 'effect'

import { HumanName } from '../data-types/index.ts'
import type { FhirResource } from '../resources/fhir-resource.ts'
import type * as Patient from '../resources/patient/patient.ts'
import type * as Practitioner from '../resources/practitioner/practitioner.ts'

/**
 * How well a stored resource matches a query, graded as FHIR's `$match` grades
 * a candidate (the `match-grade` extension's value set), and the grading of
 * Patients and Practitioners by name (and a Patient's birth date).
 *
 * @packageDocumentation
 */

/**
 * A candidate's grade: `certain` (the one stored resource carrying any of
 * the query's identifiers), `probable` and `possible` (it agrees with the
 * query, more or less), and `certainly-not`, which the value set holds and
 * nothing here gives.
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
 * Whether `grade` is `certain` or `probable`. In FHIR's match-grade value
 * set these are the grades whose definitions leave additional review
 * optional, where a `possible` match is one to review.
 */
const mayNotNeedAdditionalReview = (grade: Type): boolean =>
  grade === 'certain' || grade === 'probable'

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

/** What {@link comparableNamesOf} read each list of names as, by the list, which never changes. */
const comparableNamesFound = new WeakMap<
  readonly (typeof HumanName.Schema.Type)[],
  readonly ComparableName[]
>()

/**
 * Every name of `names` that can be compared ({@link comparableNameOf}), in
 * the order of `names`. A list is read once, however many others it is
 * graded against.
 */
const comparableNamesOf = (
  names: readonly (typeof HumanName.Schema.Type)[]
): readonly ComparableName[] => {
  const found = comparableNamesFound.get(names)
  if (found !== undefined) return found
  const comparableNames = Array.filterMap(names, comparableNameOf)
  comparableNamesFound.set(names, comparableNames)
  return comparableNames
}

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
 * for the resources `names` can grade against is sent with.
 */
const familySearchWordsOf = (names: readonly (typeof HumanName.Schema.Type)[]): readonly string[] =>
  Array.dedupe(
    comparableNamesOf(names).flatMap(({ family }) => family.split(' ').filter(isSearchableWord))
  )

/** Whether `name` has a given name and every one it has is among `other`'s. */
const isGivenCoveredBy = (name: ComparableName, other: ComparableName): boolean =>
  Array.isNonEmptyReadonlyArray(name.given) &&
  name.given.every((given) => other.given.includes(given))

/** Whether either name has a given name and every one it has is among the other's. */
const givenNamesCovered = (queryName: ComparableName, storedName: ComparableName): boolean =>
  isGivenCoveredBy(queryName, storedName) || isGivenCoveredBy(storedName, queryName)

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

/** How the birth dates of two Patients compare: `one missing` when either states none. */
type BirthDates = 'same' | 'different' | 'one missing'

/** How the birth dates of `first` and `second` compare. */
const birthDatesOf = (first: Patient.Type, second: Patient.Type): BirthDates => {
  if (first.birthDate === null || second.birthDate === null) return 'one missing'
  return first.birthDate === second.birthDate ? 'same' : 'different'
}

/**
 * Whether both are Patients, both state a birth date, and the two differ: two
 * people, whatever else they share.
 */
const areBornOnDifferentDays = (first: FhirResource, second: FhirResource): boolean =>
  first.resourceType === 'Patient' &&
  second.resourceType === 'Patient' &&
  birthDatesOf(first, second) === 'different'

/**
 * A patient's name against a stored one, their birth dates already equal:
 * `probable` when the family names are equal and either name has every
 * given name the other has (at least one); `possible` when the family
 * names are equal and the given names are not so covered, or when the family
 * names differ and any given name is shared.
 */
const patientNameGrade = (
  queryName: ComparableName,
  storedName: ComparableName
): Option.Option<Type> => {
  if (queryName.family === storedName.family) {
    return Option.some(givenNamesCovered(queryName, storedName) ? 'probable' : 'possible')
  }
  return anyGivenNameShared(queryName, storedName) ? Option.some('possible') : Option.none()
}

/**
 * A patient's name against a stored one, one of the two stating no birth
 * date: `possible` when the family names are equal and either name has every
 * given name the other has (at least one). Never `probable`: a parent and a
 * child can share a name.
 */
const undatedPatientNameGrade = (
  queryName: ComparableName,
  storedName: ComparableName
): Option.Option<Type> =>
  queryName.family === storedName.family && givenNamesCovered(queryName, storedName)
    ? Option.some('possible')
    : Option.none()

/**
 * A practitioner's name against a stored one: `probable` when the family
 * names are equal and either name has every given name the other has
 * (at least one); `possible` when the family names are equal and one of them
 * has no given name ("Dr. Smith"), or the first given names share their
 * initial (`J` and `Jonathan`).
 */
const practitionerNameGrade = (
  queryName: ComparableName,
  storedName: ComparableName
): Option.Option<Type> => {
  if (queryName.family !== storedName.family) return Option.none()
  if (givenNamesCovered(queryName, storedName)) return Option.some('probable')
  const isEitherGivenMissing = [queryName, storedName].some(({ given }) =>
    Array.isEmptyReadonlyArray(given)
  )
  return isEitherGivenMissing || firstInitialsAgree(queryName, storedName)
    ? Option.some('possible')
    : Option.none()
}

/** The best grade any name of `queryNames` takes against any of `storedNames` by `nameGrade`. */
const bestNameGrade = (
  queryNames: readonly (typeof HumanName.Schema.Type)[],
  storedNames: readonly (typeof HumanName.Schema.Type)[],
  nameGrade: (queryName: ComparableName, storedName: ComparableName) => Option.Option<Type>
): Option.Option<Type> => {
  const comparableStoredNames = comparableNamesOf(storedNames)
  const grades = comparableNamesOf(queryNames).flatMap((queryName) =>
    Array.filterMap(comparableStoredNames, (storedName) => nameGrade(queryName, storedName))
  )
  return Array.isNonEmptyReadonlyArray(grades)
    ? Option.some(Array.min(grades, bestFirst))
    : Option.none()
}

/**
 * Whether the Patient `query` can grade any stored Patient
 * ({@link patientGradeOf}): it has a name with a family name.
 */
const canGradePatient = (query: Patient.Type): boolean =>
  Array.isNonEmptyReadonlyArray(comparableNamesOf(query.name))

/**
 * Whether the Practitioner `query` can grade any stored Practitioner
 * ({@link practitionerGradeOf}): it has a name with a family name.
 */
const canGradePractitioner = (query: Practitioner.Type): boolean =>
  Array.isNonEmptyReadonlyArray(comparableNamesOf(query.name))

/**
 * Whether two Patients' names could be one person's: equal family names, and
 * either has every given name the other has, or neither has one.
 */
const patientNamesAgree = (first: ComparableName, second: ComparableName): boolean =>
  first.family === second.family &&
  (givenNamesCovered(first, second) ||
    [first, second].every(({ given }) => Array.isEmptyReadonlyArray(given)))

/**
 * Whether two people who share an identifier have a name in common:
 *
 * - two Patients, when any name of one and any of the other agree
 *   ({@link patientNamesAgree});
 * - two Practitioners, when their names match at any grade
 *   ({@link practitionerNameGrade}).
 *
 * `false` for any other two, and when either states no name to compare.
 *
 * @remarks
 * A Patient's initial is not the name it may stand for, since twins can share
 * one. A doctor is often printed by initial or by surname, and two under one
 * licence number are not twins.
 */
const namesAgree = (first: FhirResource, second: FhirResource): boolean => {
  if (first.resourceType === 'Patient' && second.resourceType === 'Patient') {
    const secondNames = comparableNamesOf(second.name)
    return comparableNamesOf(first.name).some((firstName) =>
      secondNames.some((secondName) => patientNamesAgree(firstName, secondName))
    )
  }
  return (
    first.resourceType === 'Practitioner' &&
    second.resourceType === 'Practitioner' &&
    Option.isSome(practitionerGradeOf(first, second))
  )
}

/**
 * The grade the stored Patient `stored` takes as a match of `query`:
 * `probable` or `possible` by name ({@link patientNameGrade}) when both state
 * the same birth date, `possible` by name ({@link undatedPatientNameGrade})
 * when either states none, `None` when the two dates differ.
 *
 * @remarks
 * Names compare as {@link comparableNameOf} reads them, any name of the
 * query against any name of the stored resource, the best grade winning. The
 * comparison is exact once normalised: no phonetic or fuzzy matching. The
 * grade is the same the other way round, so which of two records is stored
 * first changes nothing.
 */
const patientGradeOf = (query: Patient.Type, stored: Patient.Type): Option.Option<Type> =>
  Match.value(birthDatesOf(query, stored)).pipe(
    Match.when('same', () => bestNameGrade(query.name, stored.name, patientNameGrade)),
    Match.when('one missing', () =>
      bestNameGrade(query.name, stored.name, undatedPatientNameGrade)
    ),
    Match.when('different', () => Option.none()),
    Match.exhaustive
  )

/**
 * The grade the stored Practitioner `stored` takes as a match of `query`:
 * `probable` or `possible` by name ({@link practitionerNameGrade}), else
 * `None`. Names compare as {@link patientGradeOf}'s do.
 */
const practitionerGradeOf = (
  query: Practitioner.Type,
  stored: Practitioner.Type
): Option.Option<Type> => bestNameGrade(query.name, stored.name, practitionerNameGrade)

/** The family names `names` can be compared by, each as {@link comparableNamesOf} reads it. */
const familyKeysOf = (names: readonly (typeof HumanName.Schema.Type)[]): readonly string[] =>
  comparableNamesOf(names).map(({ family }) => `family ${family}`)

/**
 * What a Patient can be graded under: its family names and its birth date.
 * Two Patients that grade ({@link patientGradeOf}) share at least one.
 */
const patientGradingKeysOf = (patient: Patient.Type): readonly string[] =>
  patient.birthDate === null
    ? familyKeysOf(patient.name)
    : [...familyKeysOf(patient.name), `born ${patient.birthDate}`]

/**
 * What a Practitioner can be graded under: its family names. Two
 * Practitioners that grade ({@link practitionerGradeOf}) share at least one.
 */
const practitionerGradingKeysOf = (practitioner: Practitioner.Type): readonly string[] =>
  familyKeysOf(practitioner.name)

export {
  areBornOnDifferentDays,
  bestFirst,
  canGradePatient,
  canGradePractitioner,
  comparableNamesOf,
  familySearchWordsOf,
  mayNotNeedAdditionalReview,
  namesAgree,
  patientGradeOf,
  patientGradingKeysOf,
  practitionerGradeOf,
  practitionerGradingKeysOf,
}
export type { ComparableName, Type }
