import { Array as Arr, Option, Schema, String as Str } from 'effect'

import { comparableOf, type Named } from './human-name-comparable.ts'
import { comparableWordOf } from './human-name-parts.ts'
import * as Period from './period.ts'

/*
 * One name covering another: two names of one person's records where one
 * says no more than the other, so a record made from both keeps the other
 * alone. Apart from the `HumanName` schema, as `human-name-comparable.ts`
 * is; `HumanName` re-exports it.
 */

/** A name one covers another by: the fields {@link isCoveredBy} reads, and the prefixes and suffixes a name that covers it takes from it. */
interface Coverable extends Named {
  readonly prefix: readonly string[]
  readonly suffix: readonly string[]
  readonly use: string | null
  readonly period: Period.Type | null
}

const isSamePeriod = Schema.equivalence(Period.Schema)

/** Whether `name` states a family name: a name without one is never covered and covers none. */
const statesFamily = (name: Coverable): boolean => Str.isNonEmpty(Str.trim(name.family ?? ''))

/** Whether `leading` is the first words of `words`, as many as it has, or all of them. */
const isLeadingPartOf = (leading: readonly string[], words: readonly string[]): boolean =>
  leading.length <= words.length && leading.every((word, index) => words[index] === word)

/**
 * Whether `name` is covered by `coveringName`: both state a family name,
 * the two are equal and `name`'s given names are the first of
 * `coveringName`'s, or all of them, as two names are compared
 * (`comparableOf`: lower-cased, without diacritics, single-spaced), and
 * `name`'s `use` and `period` are absent or equal to `coveringName`'s.
 * "Nadia Okafor" is covered by "NADIA TOBY OKAFOR"; "TOBY OKAFOR" is not, its
 * given name not the first of the other's. Two names cover each other when
 * they are equal but for their `text`, prefixes and suffixes.
 */
const isCoveredBy = (name: Coverable, coveringName: Coverable): boolean =>
  statesFamily(name) &&
  statesFamily(coveringName) &&
  (name.use === null || name.use === coveringName.use) &&
  (name.period === null ||
    (coveringName.period !== null && isSamePeriod(name.period, coveringName.period))) &&
  Option.exists(
    Option.all([comparableOf(name), comparableOf(coveringName)]),
    ([comparable, coveringComparable]) =>
      comparable.family === coveringComparable.family &&
      isLeadingPartOf(comparable.given, coveringComparable.given)
  )

/** `words`, then each of `others` none of them is, ignoring case and diacritics (`comparableWordOf`), once. */
const withWordsNotHeld = (words: readonly string[], others: readonly string[]): readonly string[] =>
  Arr.dedupeWith(
    [...words, ...others],
    (left, right) => comparableWordOf(left) === comparableWordOf(right)
  )

/**
 * `coveringName` with each prefix and suffix of `coveredName` it lacks,
 * ignoring case and diacritics, after its own; `coveringName` as written
 * otherwise, its `text` included.
 */
const withPrefixesAndSuffixesOf = <TName extends Coverable>(
  coveringName: TName,
  coveredName: Coverable
): TName => ({
  ...coveringName,
  prefix: withWordsNotHeld(coveringName.prefix, coveredName.prefix),
  suffix: withWordsNotHeld(coveringName.suffix, coveredName.suffix),
})

/**
 * The names of `names` that no other covers ({@link isCoveredBy}), in their
 * order, each with the prefixes and suffixes of the names it covers
 * ({@link withPrefixesAndSuffixesOf}). Of two names that cover each other,
 * the earlier stands. A name covered is folded into the first name that
 * stands and covers it.
 *
 * @remarks
 * Covering is transitive, so every name covered is covered by one that
 * stands. A name with no family name stands, unless another is equal to it
 * whole, which the caller compares.
 */
const combinedNamesOf = <TName extends Coverable>(names: readonly TName[]): readonly TName[] => {
  const indexed = names.map((name, index) => ({ name, index }))
  const isCovered = ({ name, index }: { readonly name: TName; readonly index: number }): boolean =>
    indexed.some(
      (other) =>
        other.index !== index &&
        isCoveredBy(name, other.name) &&
        !(isCoveredBy(other.name, name) && index < other.index)
    )
  const [standing, covered] = Arr.partition(indexed, isCovered)
  return standing.map(({ name: standingName, index: standingIndex }) =>
    Arr.reduce(
      covered.filter(({ name: coveredName }) =>
        Option.exists(
          Arr.findFirst(standing, ({ name }) => isCoveredBy(coveredName, name)),
          ({ index }) => index === standingIndex
        )
      ),
      standingName,
      (folded, { name: coveredName }) => withPrefixesAndSuffixesOf(folded, coveredName)
    )
  )
}

export { combinedNamesOf, isCoveredBy, withPrefixesAndSuffixesOf }
export type { Coverable }
