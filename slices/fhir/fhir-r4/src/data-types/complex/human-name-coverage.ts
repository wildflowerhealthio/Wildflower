import { Array as Arr, Option, Schema, String as Str } from 'effect'

import { type Comparable, comparableOfParts, type Named } from './human-name-comparable.ts'
import { comparableWordOf, partsReadFullyOf } from './human-name-parts.ts'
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

/** `name` as two names of one person are compared: its parts read fully (`partsReadFullyOf`), folded as any two names are (`comparableOfParts`). */
const comparableReadFullyOf = (name: Coverable): Option.Option<Comparable> =>
  Option.flatMap(partsReadFullyOf(name), comparableOfParts)

/** Whether `leading` is the first words of `words`, as many as it has, or all of them. */
const isLeadingPartOf = (leading: readonly string[], words: readonly string[]): boolean =>
  leading.length <= words.length && leading.every((word, index) => words[index] === word)

/**
 * Whether `name` is covered by `coveringName`: both state a family name,
 * the two are equal and `name`'s given names are the first of
 * `coveringName`'s, or all of them, read with the titles, credentials and
 * generational suffixes written in them left out ({@link comparableReadFullyOf}:
 * lower-cased, without diacritics, single-spaced), and `name`'s `use` and
 * `period` are absent or equal to `coveringName`'s. "Nadia Okafor" is
 * covered by "NADIA TOBY OKAFOR"; "TOBY OKAFOR" is not, its given name not
 * the first of the other's. Two names cover each other when they are equal
 * but for their `text`, prefixes and suffixes, those written in their parts
 * ("DR. SIMON HALLORAN", "SIMON HALLORAN MD") included.
 */
const isCoveredBy = (name: Coverable, coveringName: Coverable): boolean =>
  statesFamily(name) &&
  statesFamily(coveringName) &&
  (name.use === null || name.use === coveringName.use) &&
  (name.period === null ||
    (coveringName.period !== null && isSamePeriod(name.period, coveringName.period))) &&
  Option.exists(
    Option.all([comparableReadFullyOf(name), comparableReadFullyOf(coveringName)]),
    ([comparable, coveringComparable]) =>
      comparable.family === coveringComparable.family &&
      isLeadingPartOf(comparable.given, coveringComparable.given)
  )

/** A word written around a name as two are compared: ignoring case, diacritics (`comparableWordOf`) and dots, so "Dr." and "DR" are one, and "M.D." and "MD". */
const aroundWordKeyOf = (word: string): string => comparableWordOf(word).replaceAll('.', '')

/**
 * The words written around `name`: its own `prefix` and `suffix`, then the
 * doctor's titles, credentials and generational suffixes read out of its
 * family and given names (`partsReadFullyOf`: "DR." of `given: ['DR.', 'SIMON']`,
 * "MD" of `family: 'HALLORAN MD'`), titles to `prefix` and the rest to
 * `suffix`.
 */
const wordsAroundOf = (
  name: Coverable
): { readonly prefix: readonly string[]; readonly suffix: readonly string[] } => {
  const inParts = Option.match(partsReadFullyOf(name), {
    onNone: () => ({ prefix: [], suffix: [] }),
    onSome: ({ prefix, suffix }) => ({ prefix, suffix }),
  })
  return {
    prefix: [...name.prefix, ...inParts.prefix],
    suffix: [...name.suffix, ...inParts.suffix],
  }
}

/** Each word of `offered` that none of `held` is ({@link aroundWordKeyOf}), once, as first written. */
const wordsNotHeld = (held: readonly string[], offered: readonly string[]): readonly string[] => {
  const heldKeys = new Set(held.map(aroundWordKeyOf))
  return Arr.dedupeWith(
    offered.filter((word) => !heldKeys.has(aroundWordKeyOf(word))),
    (left, right) => aroundWordKeyOf(left) === aroundWordKeyOf(right)
  )
}

/**
 * `coveringName` with each word written around `coveredName`
 * ({@link wordsAroundOf}) that none written around it is, ignoring case,
 * diacritics and dots, added to its `prefix` or `suffix` after its own, once
 * and as first written. `coveringName` is otherwise as written: its `text`,
 * and a title or credential written inside its own family or given names,
 * stay where they are.
 */
const withPrefixesAndSuffixesOf = <TName extends Coverable>(
  coveringName: TName,
  coveredName: Coverable
): TName => {
  const held = wordsAroundOf(coveringName)
  const offered = wordsAroundOf(coveredName)
  return {
    ...coveringName,
    prefix: [...coveringName.prefix, ...wordsNotHeld(held.prefix, offered.prefix)],
    suffix: [...coveringName.suffix, ...wordsNotHeld(held.suffix, offered.suffix)],
  }
}

/**
 * The names of `names` that no other covers ({@link isCoveredBy}), in their
 * order, each with the prefixes and suffixes of the names it covers, those
 * written inside their family and given names included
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
