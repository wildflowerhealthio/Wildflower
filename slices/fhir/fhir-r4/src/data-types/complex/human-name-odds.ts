import { Array as Arr, String as Str } from 'effect'

import { type Comparable, comparablesOf, type Named } from './human-name-comparable.ts'

/*
 * Whether two records' names can be one person's, apart from the
 * `HumanName` schema as `human-name-comparable.ts` is. `HumanName`
 * re-exports it.
 */

/** Whether `name` states a family name, so which of its words is the family name is not guessed from its `text`. */
const statesFamily = ({ family }: Named): boolean => Str.isNonEmpty(Str.trim(family ?? ''))

/** The words of a family name as compared, a hyphen parting two as a space does. */
const familyWordsOf = ({ family }: Comparable): readonly string[] =>
  family.split(/[\s-]+/u).filter(Str.isNonEmpty)

/** Whether every word of one family name is in the other: "Banks" and "Banks-Ashford", "Cruz" and "de la Cruz". */
const couldBeOneFamilyName = (first: Comparable, second: Comparable): boolean => {
  const [firstWords, secondWords] = [familyWordsOf(first), familyWordsOf(second)]
  return (
    firstWords.every((word) => secondWords.includes(word)) ||
    secondWords.every((word) => firstWords.includes(word))
  )
}

/** Whether two given names are equal, or one is the other's initial: "J." and "Jonathan". */
const couldBeOneGivenName = (first: string, second: string): boolean => {
  const [firstLetters, secondLetters] = [first.replaceAll('.', ''), second.replaceAll('.', '')]
  return (
    firstLetters === secondLetters ||
    (firstLetters.length === 1 && secondLetters.startsWith(firstLetters)) ||
    (secondLetters.length === 1 && firstLetters.startsWith(secondLetters))
  )
}

/** Whether each given name of one name could be one of the other's: "Tyra" and "Tyra Belle", and any with a name that states none. */
const couldBeOnePersonsGivenNames = (first: Comparable, second: Comparable): boolean => {
  const [fewer, more] =
    first.given.length <= second.given.length
      ? [first.given, second.given]
      : [second.given, first.given]
  return fewer.every((given) => more.some((other) => couldBeOneGivenName(given, other)))
}

/**
 * Whether two records' names are at odds: each states a name with a family
 * name, and none of one's could be the name of the person any of the
 * other's names. "Tyra Banks" and "Nadia Banks" are at odds, though they
 * share a part. "Tyra Banks" is with none of "Tyra Belle Banks", "T. Banks",
 * "Banks" alone and "Tyra Banks-Ashford".
 *
 * @remarks
 * Names compare as `HumanName.comparableOf` reads them, ignoring case and
 * accents. A name stated only as `text` is left out: which of its words is
 * the family name is a guess, and a wrong one would set a person at odds
 * with themselves. A person who changed their whole family name is at odds
 * with their former name, unless one record states both.
 */
const areNamesAtOdds = (firstNames: readonly Named[], secondNames: readonly Named[]): boolean => {
  const first = comparablesOf(firstNames.filter(statesFamily))
  const second = comparablesOf(secondNames.filter(statesFamily))
  return (
    Arr.isNonEmptyReadonlyArray(first) &&
    Arr.isNonEmptyReadonlyArray(second) &&
    !first.some((firstName) =>
      second.some(
        (secondName) =>
          couldBeOneFamilyName(firstName, secondName) &&
          couldBeOnePersonsGivenNames(firstName, secondName)
      )
    )
  )
}

export { areNamesAtOdds }
