import { Array as Arr, Option, String as Str } from 'effect'

import type { Displayable } from './human-name-display.ts'
import {
  comparableWordOf,
  isTitleCredentialOrSuffix,
  type Parts,
  partsOf,
} from './human-name-parts.ts'

/*
 * A name as two names are compared, and the words of one that can find it
 * in a search, apart from the `HumanName` schema as `human-name-parts.ts`
 * is. `HumanName` re-exports it.
 */

/**
 * A name as two names are compared: its parts as {@link partsOf} reads
 * them, each word lower-cased and without diacritics
 * ({@link comparableWordOf}).
 */
interface Comparable {
  readonly family: string
  readonly given: readonly string[]
}

/** A name a comparable name is read from: the fields {@link partsOf} reads. */
type Named = Pick<Displayable, 'family' | 'given' | 'text'>

/** `words` as compared ({@link comparableWordOf}), without a word that leaves nothing. */
const comparableWordsOf = (words: readonly string[]): readonly string[] =>
  words.map(comparableWordOf).filter(Str.isNonEmpty)

/**
 * `parts`, a name's parts as read, as they are compared; `None` when no
 * family name is left.
 */
const comparableOfParts = (parts: Pick<Parts, 'family' | 'given'>): Option.Option<Comparable> =>
  Option.liftPredicate(
    {
      family: comparableWordsOf(parts.family.split(' ')).join(' '),
      given: comparableWordsOf(parts.given),
    },
    ({ family }) => Str.isNonEmpty(family)
  )

/**
 * `name` as it is compared; `None` when no family name is left, so a name
 * without one is not compared.
 */
const comparableOf = (name: Named): Option.Option<Comparable> =>
  Option.flatMap(partsOf(name), comparableOfParts)

/**
 * What {@link comparablesOf} gave each list of names, by the list: a cache
 * for the life of the module.
 *
 * @remarks
 * Safe because the list is the key and nothing else is: weakly held, so an
 * entry goes when its list does, and a decoded resource's names are never
 * changed in place, so a list gives the same names each time it is read.
 * A caller that builds a list of names and then changes it would be given
 * what it held at first (the Consumer Gotchas Reference says so).
 */
const comparablesFound = new WeakMap<readonly Named[], readonly Comparable[]>()

/**
 * Every name of `names` that can be compared ({@link comparableOf}), in the order of `names`.
 *
 * @remarks
 * Read once per list and kept while the list is: a batch compares one
 * person's names with every other's who shares a number or a birth date.
 */
const comparablesOf = (names: readonly Named[]): readonly Comparable[] => {
  const found = comparablesFound.get(names)
  if (found !== undefined) return found

  const comparables = Arr.filterMap(names, comparableOf)
  comparablesFound.set(names, comparables)
  return comparables
}

/** Whether any name of `names` can be compared with another's ({@link comparableOf}): one with a family name. */
const hasComparable = (names: readonly Named[]): boolean =>
  Arr.isNonEmptyReadonlyArray(comparablesOf(names))

/** Whether `word` is of a script with capital and small letters. */
const hasCase = (word: string): boolean => word.toUpperCase() !== word.toLowerCase()

/**
 * Whether `word` can find the names it is part of: not a doctor's title, a
 * credential or a generational suffix ({@link isTitleCredentialOrSuffix}),
 * and more than one letter once its dots are dropped, so not an initial. One
 * letter of a script without case is a name ("李"), not an initial.
 */
const isSearchableWord = (word: string): boolean =>
  /\p{L}/u.test(word) &&
  (word.replaceAll('.', '').length > 1 || !hasCase(word)) &&
  !isTitleCredentialOrSuffix(word)

/**
 * The words of the family names of `names`, as {@link comparablesOf} reads
 * them (lower-cased, without diacritics), each once, without the words that
 * cannot find a name ({@link isSearchableWord}): what a `name` search for
 * the stored resources so named is sent with.
 */
const familySearchWordsOf = (names: readonly Named[]): readonly string[] =>
  Arr.dedupe(
    comparablesOf(names).flatMap(({ family }) => family.split(' ').filter(isSearchableWord))
  )

/** Whether `queryName` has a given name and every one it has is among `storedName`'s. */
const givenNamesCovered = (queryName: Comparable, storedName: Comparable): boolean =>
  Arr.isNonEmptyReadonlyArray(queryName.given) &&
  queryName.given.every((given) => storedName.given.includes(given))

/** Whether any given name of `queryName` is among `storedName`'s. */
const anyGivenNameShared = (queryName: Comparable, storedName: Comparable): boolean =>
  queryName.given.some((given) => storedName.given.includes(given))

/** Whether both names have a first given name and the two start with the same letter. */
const firstInitialsAgree = (queryName: Comparable, storedName: Comparable): boolean =>
  Option.zipWith(
    Arr.head(queryName.given),
    Arr.head(storedName.given),
    (queryGiven, storedGiven) => queryGiven[0] === storedGiven[0]
  ).pipe(Option.getOrElse(() => false))

export {
  anyGivenNameShared,
  comparableOf,
  comparableOfParts,
  comparablesOf,
  familySearchWordsOf,
  firstInitialsAgree,
  givenNamesCovered,
  hasCase,
  hasComparable,
}
export type { Comparable, Named }
