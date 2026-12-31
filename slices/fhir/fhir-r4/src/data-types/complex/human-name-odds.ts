import { Array as Arr, Option, String as Str } from 'effect'

import { hasCase, type Named } from './human-name-comparable.ts'
import { comparableWordOf, isGenerationalSuffix, partsReadFullyOf } from './human-name-parts.ts'

/*
 * Whether two records' names can be one person's, apart from the
 * `HumanName` schema as `human-name-comparable.ts` is. `HumanName`
 * re-exports it.
 */

/** A name two records' names are compared by: what it is, and the suffixes written beside it. */
interface NamedWithSuffix extends Named {
  readonly suffix?: readonly string[] | null | undefined
}

/** Whether `name` states a family name, so which of its words is the family name is not guessed from its `text`. */
const statesFamily = ({ family }: Named): boolean => Str.isNonEmpty(Str.trim(family ?? ''))

/**
 * The words of `namePart` as two spellings of one name are compared: without
 * case or accents (`comparableWordOf`), parted by a space, a hyphen or a
 * dot, each its letters alone. "Mary-Ann" is
 * "mary" and "ann", "J.R." is "j" and "r", and "O'Brien" is "obrien"
 * however its apostrophe is written.
 */
const wordsOf = (namePart: string): readonly string[] =>
  comparableWordOf(namePart)
    .split(/[\s.\p{Pd}]+/u)
    .map((word) => word.replaceAll(/[^\p{L}\p{M}\p{N}]/gu, ''))
    .filter(Str.isNonEmpty)

/** A name's family and given names, each as its words ({@link wordsOf}), and the generational suffixes it states ("jr", "iii"). */
interface NameWords {
  readonly family: readonly string[]
  readonly given: readonly string[]
  readonly generations: readonly string[]
}

/**
 * `name` as its words, the titles, credentials and generational suffixes
 * written in its parts read out of them (`partsReadFullyOf`); `None` for one
 * with no family name.
 *
 * @remarks
 * Some names are spelled as such a word: the family names "Ii" and "Md", and
 * "Md" for Mohammed. So a part reading them out would leave empty is kept as
 * written, but for a generational suffix among given names.
 */
const nameWordsOf = (name: NamedWithSuffix): Option.Option<NameWords> => {
  const readFully = partsReadFullyOf(name)
  const suffixes = [
    ...(name.suffix ?? []),
    ...Option.match(readFully, { onNone: () => [], onSome: ({ suffix }) => suffix }),
  ]
  const givenAsWritten = (name.given ?? []).filter((given) => !isGenerationalSuffix(given))
  return readFully.pipe(
    Option.orElse(() =>
      Option.liftPredicate({ family: name.family ?? '', given: givenAsWritten }, () =>
        statesFamily(name)
      )
    ),
    Option.map(({ family, given }) => ({
      family: wordsOf(family),
      given: (given.length > 0 ? given : givenAsWritten).flatMap(wordsOf),
      generations: suffixes.filter(isGenerationalSuffix).flatMap(wordsOf),
    }))
  )
}

/**
 * What {@link nameWordsOfEach} gave each list of names, by the list: a cache
 * for the life of the module, safe as `comparablesOf`'s is, being keyed
 * weakly by a list nothing changes in place.
 */
const nameWordsFound = new WeakMap<readonly NamedWithSuffix[], readonly NameWords[]>()

/** The words of each of `names` that has a family name ({@link nameWordsOf}), read once per list and kept while the list is, as `comparablesOf` is. */
const nameWordsOfEach = (names: readonly NamedWithSuffix[]): readonly NameWords[] => {
  const found = nameWordsFound.get(names)
  if (found !== undefined) return found

  const nameWords = Arr.filterMap(names, nameWordsOf)
  nameWordsFound.set(names, nameWords)
  return nameWords
}

/** Whether `initial` is one letter, and `word` starts with it. One letter of a script without case is a whole name, not an initial. */
const isInitialOf = (initial: string, word: string): boolean =>
  initial.length === 1 && hasCase(initial) && word.startsWith(initial)

/** Whether two words are equal, or one is the other's initial: "j" and "jonathan". */
const couldBeOneWord = (first: string, second: string): boolean =>
  first === second || isInitialOf(first, second) || isInitialOf(second, first)

/** Whether each of `words` could be one of `others`. */
const areAllAmong = (words: readonly string[], others: readonly string[]): boolean =>
  words.every((word) => others.some((other) => couldBeOneWord(word, other)))

/** Whether one of two lists of words could be part of the other, or they are the same letters parted otherwise: "Mary Ann" and "Maryann". */
const couldBeOneOfTheOther = (first: readonly string[], second: readonly string[]): boolean => {
  if (first.join('') === second.join('')) return true
  if (first.length === second.length) {
    return areAllAmong(first, second) && areAllAmong(second, first)
  }
  return first.length < second.length ? areAllAmong(first, second) : areAllAmong(second, first)
}

/** Whether both state a generational suffix and share none: "John Smith Jr" and "John Smith Sr". */
const areOfDifferentGenerations = (first: NameWords, second: NameWords): boolean =>
  first.generations.length > 0 &&
  second.generations.length > 0 &&
  !first.generations.some((generation) => second.generations.includes(generation))

/**
 * Whether two records' names are at odds: each states a name with a family
 * name, and none of one's could be the name of the person any of the
 * other's names. "Tyra Banks" and "Nadia Banks" are at odds, though they
 * share a part. "Tyra Banks" is with none of "Tyra Belle Banks", "T. Banks",
 * "Banks" alone and "Tyra Banks-Ashford". The same whichever comes first.
 *
 * @remarks
 * Two names could be one person's when the words of one's family name could
 * be among the other's, and the same of their given names
 * ({@link couldBeOneOfTheOther}), ignoring case, accents and punctuation,
 * unless their generational suffixes differ
 * ({@link areOfDifferentGenerations}). A
 * record named only as `text` is at odds with none: which of its words is
 * the family name is a guess, and a wrong one would set a person at odds
 * with themselves. Beside a structured name, a `text` that agrees still
 * says that they may be one. A person who changed their whole family name is
 * at odds with their former name, unless one record states both.
 */
const areNamesAtOdds = (
  firstNames: readonly NamedWithSuffix[],
  secondNames: readonly NamedWithSuffix[]
): boolean => {
  const secondNameWords = nameWordsOfEach(secondNames)
  return (
    firstNames.some(statesFamily) &&
    secondNames.some(statesFamily) &&
    !nameWordsOfEach(firstNames).some((first) =>
      secondNameWords.some(
        (second) =>
          couldBeOneOfTheOther(first.family, second.family) &&
          couldBeOneOfTheOther(first.given, second.given) &&
          !areOfDifferentGenerations(first, second)
      )
    )
  )
}

export { areNamesAtOdds }
