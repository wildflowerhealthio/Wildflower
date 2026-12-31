import { Array as Arr, Option, String as Str } from 'effect'

import { type Comparable, comparableOfParts, hasCase, type Named } from './human-name-comparable.ts'
import { partsReadFullyOf } from './human-name-parts.ts'

/*
 * Whether two records' names can be one person's, apart from the
 * `HumanName` schema as `human-name-comparable.ts` is. `HumanName`
 * re-exports it.
 */

/** Whether `name` states a family name, so which of its words is the family name is not guessed from its `text`. */
const statesFamily = ({ family }: Named): boolean => Str.isNonEmpty(Str.trim(family ?? ''))

/**
 * The words of `namePart` as two spellings of one name are compared: parted
 * by a space, a hyphen or a dot, each its letters alone. "Mary-Ann" is
 * "mary" and "ann", "J.R." is "j" and "r", and "O'Brien" is "obrien"
 * however its apostrophe is written.
 */
const wordsOf = (namePart: string): readonly string[] =>
  namePart
    .split(/[\s.\p{Pd}]+/u)
    .map((word) => word.replaceAll(/[^\p{L}\p{M}\p{N}]/gu, ''))
    .filter(Str.isNonEmpty)

/** A name's family and given names, each as its words ({@link wordsOf}). */
interface NameWords {
  readonly family: readonly string[]
  readonly given: readonly string[]
}

const nameWordsOf = ({ family, given }: Comparable): NameWords => ({
  family: wordsOf(family),
  given: given.flatMap(wordsOf),
})

/** The names of `names` as their words, read without the titles, credentials and generational suffixes written in them (`partsReadFullyOf`); a name with no family name is left out. */
const allNameWordsOf = (names: readonly Named[]): readonly NameWords[] =>
  Arr.filterMap(names, (name) =>
    partsReadFullyOf(name).pipe(Option.flatMap(comparableOfParts), Option.map(nameWordsOf))
  )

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
 * ({@link couldBeOneOfTheOther}), ignoring case, accents and punctuation. A
 * record named only as `text` is at odds with none: which of its words is
 * the family name is a guess, and a wrong one would set a person at odds
 * with themselves. Beside a structured name, a `text` that agrees still
 * says that they may be one. A person who changed their whole family name is
 * at odds with their former name, unless one record states both.
 */
const areNamesAtOdds = (firstNames: readonly Named[], secondNames: readonly Named[]): boolean => {
  const secondNameWords = allNameWordsOf(secondNames)
  return (
    firstNames.some(statesFamily) &&
    secondNames.some(statesFamily) &&
    !allNameWordsOf(firstNames).some((first) =>
      secondNameWords.some(
        (second) =>
          couldBeOneOfTheOther(first.family, second.family) &&
          couldBeOneOfTheOther(first.given, second.given)
      )
    )
  )
}

export { areNamesAtOdds }
