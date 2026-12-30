import { Array as Arr, Option, Order, Schema, String as Str } from 'effect'

import { type Comparable, comparableOfParts, type Named } from './human-name-comparable.ts'
import { comparableWordOf, isGenerationalSuffix, partsReadFullyOf } from './human-name-parts.ts'
import * as Period from './period.ts'

/*
 * One name covering another: two names of one person's records where one
 * says no more of who the person is than the other, and nothing at odds with
 * it, so a record made from both keeps the other alone, with the words
 * around a name that fold in. Apart from the `HumanName` schema, as
 * `human-name-comparable.ts` is; `HumanName` re-exports it.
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

/** The keys ({@link aroundWordKeyOf}) of the words of `words` that `isKind` picks out. */
const keysOfKind = (
  words: readonly string[],
  isKind: (word: string) => boolean
): ReadonlySet<string> => new Set(words.filter(isKind).map(aroundWordKeyOf))

/**
 * Whether the words written around `name` and `otherName`
 * ({@link wordsAroundOf}) are at odds: both carry a title (a prefix) and
 * none in common ("Mr" and "Mrs"), or both carry a generational suffix and
 * not the same ones ("Sr" and "Jr"), the words compared ignoring case,
 * diacritics and dots. Credentials are never at odds ("MD" and "PhD"), and
 * a name with no word of a kind is at odds with none of that kind.
 */
const haveWordsAroundAtOdds = (name: Coverable, otherName: Coverable): boolean => {
  const around = wordsAroundOf(name)
  const otherAround = wordsAroundOf(otherName)
  const titles = keysOfKind(around.prefix, () => true)
  const otherTitles = keysOfKind(otherAround.prefix, () => true)
  const generational = keysOfKind(around.suffix, isGenerationalSuffix)
  const otherGenerational = keysOfKind(otherAround.suffix, isGenerationalSuffix)
  const titlesAtOdds =
    titles.size > 0 && otherTitles.size > 0 && ![...titles].some((key) => otherTitles.has(key))
  const generationalAtOdds =
    generational.size > 0 &&
    otherGenerational.size > 0 &&
    (generational.size !== otherGenerational.size ||
      [...generational].some((key) => !otherGenerational.has(key)))
  return titlesAtOdds || generationalAtOdds
}

/** The uses of a name in use now, beside a name that states no use. */
const CURRENT_USES: ReadonlySet<string> = new Set(['usual', 'official'])

/** Whether `period` holds no period, or one with no `end`: the name is still in use. */
const isOngoing = (period: Period.Type | null): boolean => period === null || period.end === null

/**
 * Whether `name`'s `use` and `period` let `coveringName` cover it: they are
 * the same on both (absent equal to absent), or `name` states neither and
 * `coveringName` is a name in use now, its `use` absent, `usual` or
 * `official` and its `period` with no `end`. A current name is never
 * covered by a maiden, old, nickname, temporary or anonymous name, nor by
 * one whose period has ended.
 */
const isCoveredInTime = (name: Coverable, coveringName: Coverable): boolean => {
  const isSameUse = name.use === coveringName.use
  const isSamePeriodOrNone =
    name.period === null || coveringName.period === null
      ? name.period === coveringName.period
      : isSamePeriod(name.period, coveringName.period)
  const statesNoTime = name.use === null && name.period === null
  const isCoveringCurrent =
    (coveringName.use === null || CURRENT_USES.has(coveringName.use)) &&
    isOngoing(coveringName.period)
  return (isSameUse && isSamePeriodOrNone) || (statesNoTime && isCoveringCurrent)
}

/**
 * Whether `name` is covered by `coveringName`: both state a family name,
 * the two are equal and `name`'s given names are the first of
 * `coveringName`'s, or all of them, read with the titles, credentials and
 * generational suffixes written in them left out ({@link comparableReadFullyOf}:
 * lower-cased, without diacritics, single-spaced), and their `use` and
 * `period` let it ({@link isCoveredInTime}). "Nadia Okafor" is
 * covered by "NADIA TOBY OKAFOR"; "TOBY OKAFOR" is not, its given name not
 * the first of the other's. Two names cover each other when they are equal
 * but for their `text`, prefixes and suffixes, those written in their parts
 * ("DR. SIMON HALLORAN", "SIMON HALLORAN MD") included, unless those words
 * are at odds ({@link haveWordsAroundAtOdds}): "John Smith Sr" and "John
 * Smith Jr" are two people, and neither covers the other.
 */
const isCoveredBy = (name: Coverable, coveringName: Coverable): boolean =>
  statesFamily(name) &&
  statesFamily(coveringName) &&
  !haveWordsAroundAtOdds(name, coveringName) &&
  isCoveredInTime(name, coveringName) &&
  Option.exists(
    Option.all([comparableReadFullyOf(name), comparableReadFullyOf(coveringName)]),
    ([comparable, coveringComparable]) =>
      comparable.family === coveringComparable.family &&
      isLeadingPartOf(comparable.given, coveringComparable.given)
  )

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
 * and as first written: every credential, and the titles and generational
 * suffixes only when `coveringName` carries none of that kind, so a name
 * never gathers two titles or two generations no record stated together.
 * `coveringName` is otherwise as written: its `text`, and a title or
 * credential written inside its own family or given names, stay where they
 * are.
 */
const withPrefixesAndSuffixesOf = <TName extends Coverable>(
  coveringName: TName,
  coveredName: Coverable
): TName => {
  const held = wordsAroundOf(coveringName)
  const offered = wordsAroundOf(coveredName)
  const heldGenerational = held.suffix.some(isGenerationalSuffix)
  return {
    ...coveringName,
    prefix: [
      ...coveringName.prefix,
      ...(held.prefix.length > 0 ? [] : wordsNotHeld(held.prefix, offered.prefix)),
    ],
    suffix: [
      ...coveringName.suffix,
      ...wordsNotHeld(
        held.suffix,
        offered.suffix.filter((word) => !(heldGenerational && isGenerationalSuffix(word)))
      ),
    ],
  }
}

/** A name of a list beside its place in it. */
interface Placed<TName> {
  readonly name: TName
  readonly index: number
}

/**
 * `standing`, the names that stand so far, with `covered` folded into the
 * first of them that covers it as it now is, its words so far included
 * ({@link withPrefixesAndSuffixesOf}); else with `covered` standing too, so
 * no name of the list is lost and no name takes words at odds with its own.
 */
const withCoveredNameFolded = <TName extends Coverable>(
  standing: readonly Placed<TName>[],
  covered: Placed<TName>
): readonly Placed<TName>[] =>
  Option.match(
    Arr.findFirstIndex(standing, ({ name }) => isCoveredBy(covered.name, name)),
    {
      onNone: () => [...standing, covered],
      onSome: (foldedInto) =>
        Arr.modify(standing, foldedInto, ({ name, index }) => ({
          name: withPrefixesAndSuffixesOf(name, covered.name),
          index,
        })),
    }
  )

/**
 * The names of `names` that no other covers ({@link isCoveredBy}), in their
 * order, each with the prefixes and suffixes of the names it covers, those
 * written inside their family and given names included
 * ({@link withPrefixesAndSuffixesOf}). Of two names that cover each other,
 * the earlier stands. Each name covered, in order, is folded into the first
 * name that stands and still covers it once the names before it are folded
 * in; a name covered by two names that stand gives its words to the first.
 *
 * @remarks
 * A name that stands keeps its `text` as written, so `text` may not mention
 * a prefix or suffix folded into it. Covering is not transitive across
 * words at odds: "John Smith" is covered by both "John Smith Jr" and "John
 * Smith Sr", which do not cover each other. A name covered that no name
 * standing covers once the others are folded in (it is at odds with a word
 * one of them took) stands as well, in its own place. A name with no family
 * name stands, unless another is equal to it whole, which the caller
 * compares.
 */
const combinedNamesOf = <TName extends Coverable>(names: readonly TName[]): readonly TName[] => {
  const placed = names.map((name, index): Placed<TName> => ({ name, index }))
  const isCovered = ({ name, index }: Placed<TName>): boolean =>
    placed.some(
      (other) =>
        other.index !== index &&
        isCoveredBy(name, other.name) &&
        !(isCoveredBy(other.name, name) && index < other.index)
    )
  const [standing, covered] = Arr.partition(placed, isCovered)
  return Arr.sort(
    Arr.reduce<Placed<TName>, readonly Placed<TName>[]>(covered, standing, withCoveredNameFolded),
    Order.mapInput(Order.number, ({ index }: Placed<TName>) => index)
  ).map(({ name }) => name)
}

export { combinedNamesOf, isCoveredBy, withPrefixesAndSuffixesOf }
export type { Coverable }
