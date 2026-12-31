import { Array as Arr, Option, Order, Schema, String as Str } from 'effect'

import { type Comparable, comparableOfParts, type Named } from './human-name-comparable.ts'
import { comparableWordOf, isGenerationalSuffix, partsReadFullyOf } from './human-name-parts.ts'
import * as Period from './period.ts'

/*
 * One name covering another: two names of one person's records where one
 * says no more of who the person is than the other, its titles and
 * generational suffixes included, so a record made from both keeps the other alone, with the words
 * around a name that fold in and the most detailed casing either writes. Apart from the `HumanName` schema, as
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

/** Whether `keys` holds nothing, or every key of `others`. */
const isEmptyOrHoldsAll = (keys: ReadonlySet<string>, others: ReadonlySet<string>): boolean =>
  keys.size === 0 || [...others].every((key) => keys.has(key))

/**
 * Whether the words written around `name` ({@link wordsAroundOf}) say no
 * more than those around `coveringName`: each title `name` carries (every
 * prefix is one) is one `coveringName` carries, or `coveringName` carries
 * no title; and the same for generational suffixes. The words are compared
 * ignoring case, diacritics and dots. Credentials say nothing here: any
 * two fold together ("MD" and "PhD"). So "Dr Tyra Banks" says no more than
 * "Tyra Belle Banks", whose name takes "Dr", but "Mrs Dr Tyra Banks" says
 * more than "Mrs Tyra Belle Banks", and "John Smith Jr" more than "John
 * Smith Sr".
 */
const saysNoMoreAroundThan = (name: Coverable, coveringName: Coverable): boolean => {
  const around = wordsAroundOf(name)
  const coveringAround = wordsAroundOf(coveringName)
  return (
    isEmptyOrHoldsAll(
      keysOfKind(coveringAround.prefix, () => true),
      keysOfKind(around.prefix, () => true)
    ) &&
    isEmptyOrHoldsAll(
      keysOfKind(coveringAround.suffix, isGenerationalSuffix),
      keysOfKind(around.suffix, isGenerationalSuffix)
    )
  )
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
 * ("DR. SIMON HALLORAN", "SIMON HALLORAN MD") included. And `name`'s
 * titles and generational suffixes say no more than `coveringName`'s
 * ({@link saysNoMoreAroundThan}): "John Smith Sr" and "John Smith Jr" are
 * two people, and neither covers the other.
 */
const isCoveredBy = (name: Coverable, coveringName: Coverable): boolean =>
  statesFamily(name) &&
  statesFamily(coveringName) &&
  saysNoMoreAroundThan(name, coveringName) &&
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
 * suffixes only when `coveringName` carries none of that kind. A name that
 * covers another carries every title and generation the other does, or
 * none of that kind ({@link isCoveredBy}), so folding loses none of them
 * and gathers no two that no record stated together.
 * `coveringName` is otherwise as written: its casing, its `text`, and a title or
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

/** `word` as two spellings of one word are compared for their accents: ignoring case alone, so "José" is not "JOSE". */
const uncasedOf = (word: string): string => word.normalize('NFC').toLowerCase()

/** The letters of `written` that have a capital and a small form, one letter each: not "ß", whose capital is "SS", nor a letter of a script without case. */
const casedLettersOf = (written: string): readonly string[] =>
  Array.from(written).filter(
    (character) =>
      character.toLowerCase() !== character.toUpperCase() &&
      Array.from(character.toUpperCase()).length === 1
  )

/** Whether `letter`, one of {@link casedLettersOf}, is a capital. */
const isCapital = (letter: string): boolean => letter === letter.toUpperCase()

/** Whether `written` writes both capital and small letters. */
const isInMixedCase = (written: string): boolean => {
  const letters = casedLettersOf(written)
  return letters.some(isCapital) && !letters.every(isCapital)
}

/** Whether `word` is more than one letter, all capitals: "DE", "GROßMANN", but not the initial "J". */
const isInCapitals = (word: string): boolean => {
  const letters = casedLettersOf(word)
  return letters.length > 1 && letters.every(isCapital)
}

/** How many capitals start a part inside `word`, after a small letter or a mark: 1 in "McDonald" and "O'Brien", none in "Mcdonald". None in a word with two capitals side by side: "McDONALD" is "McDonald" in capitals. */
const capitalsInsideOf = (word: string): number =>
  /\p{Lu}\p{M}*\p{Lu}/u.test(word)
    ? 0
    : [...word.matchAll(/(?<=[^\p{Lu}\p{M}]\p{M}*)\p{Lu}/gu)].length

/** A word of a name, and how much its casing says ({@link casingDetailOf}). */
interface Spelling {
  readonly word: string
  readonly detail: number
}

/**
 * How much the casing of `word` says, `isInMixedCaseName` being whether the
 * name it is written in is in mixed case. 1 when the word is in mixed case
 * itself ("Dr." of "Dr. JOHN DOE"), or is not in capitals and its name is in
 * mixed case, so "van" of "Jan van Damme" says more than "VAN"; and 1 more
 * for each capital inside it, so "McDonald" says more than "Mcdonald". Else
 * nothing (0).
 */
const casingDetailOf = (word: string, isInMixedCaseName: boolean): number =>
  isInMixedCase(word) || (isInMixedCaseName && !isInCapitals(word)) ? 1 + capitalsInsideOf(word) : 0

/** A word as a name writes it: letters, with the apostrophes, hyphens and dots among them. */
const WRITTEN_WORD = /\p{L}[\p{L}\p{M}'’.-]*/gu

/** Whether `name`'s family and given names, read as one, are in mixed case, the credentials and suffixes in them left out: "smith MD" is not. */
const isNameInMixedCase = (name: Coverable): boolean =>
  Option.exists(partsReadFullyOf(name), ({ family, given }) =>
    isInMixedCase([family, ...given].join(' '))
  )

/**
 * The words of `name` whose casing another name of the same person can be
 * written in: its family and given names and its titles, those written in
 * its parts included. Credentials and generational suffixes are left out:
 * "MD" and "III" are written as they are.
 */
const spellingsOf = (name: Coverable): readonly Spelling[] => {
  const isInMixedCaseName = isNameInMixedCase(name)
  return Option.match(partsReadFullyOf(name), {
    onNone: () => [],
    onSome: ({ family, given, prefix }) =>
      [family, ...given, ...name.prefix, ...prefix]
        .flatMap((part) => part.match(WRITTEN_WORD) ?? [])
        .map((word) => ({ word, detail: casingDetailOf(word, isInMixedCaseName) })),
  })
}

/**
 * Whether writing `word` as `spelling` drops no accent: the two are one word
 * but for their case, or `word` has none to drop.
 */
const keepsAccentsOf = (word: string, spelling: string): boolean =>
  uncasedOf(spelling) === uncasedOf(word) || uncasedOf(word) === comparableWordOf(word)

/**
 * `name` with each word of its family and given names, its titles and its
 * `text` written as the one of `otherNames` whose casing of it says the most
 * ({@link casingDetailOf}), the first of them on a tie, when that says more
 * than its own. "JOHN PAUL DOE" beside "John Doe" is "John PAUL Doe": no
 * casing is made up, so each word is as one of the names writes it.
 */
const withMostDetailedCasingOf = <TName extends Coverable>(
  name: TName,
  otherNames: readonly Coverable[]
): TName => {
  const isInMixedCaseName = isNameInMixedCase(name)
  const spellings = otherNames.flatMap(spellingsOf)
  const recased = (written: string): string =>
    written.replaceAll(
      WRITTEN_WORD,
      (word) =>
        Arr.reduce(
          spellings.filter(
            (spelling) =>
              comparableWordOf(spelling.word) === comparableWordOf(word) &&
              keepsAccentsOf(word, spelling.word)
          ),
          { word, detail: casingDetailOf(word, isInMixedCaseName) },
          (most, spelling) => (spelling.detail > most.detail ? spelling : most)
        ).word
    )
  return {
    ...name,
    family: typeof name.family === 'string' ? recased(name.family) : name.family,
    given: name.given?.map(recased) ?? name.given,
    prefix: name.prefix.map(recased),
    text: typeof name.text === 'string' ? recased(name.text) : name.text,
  }
}

/**
 * `coveringName` with what `coveredName` writes that it does not: the words
 * around the name ({@link withPrefixesAndSuffixesOf}), and the casing that
 * says more of the words both write ({@link withMostDetailedCasingOf}).
 */
const withDetailOf = <TName extends Coverable>(
  coveringName: TName,
  coveredName: Coverable
): TName =>
  withMostDetailedCasingOf(withPrefixesAndSuffixesOf(coveringName, coveredName), [coveredName])

/** A name of a list beside its place in it. */
interface Placed<TName> {
  readonly name: TName
  readonly index: number
}

/**
 * `standing`, the names that stand so far, with `covered` folded into the
 * first of them that covers it as it now is, its words so far included
 * ({@link withPrefixesAndSuffixesOf}); else with `covered` standing too, so
 * no name of the list is lost and no name takes a title or generation
 * beside one of its own.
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
 * ({@link withPrefixesAndSuffixesOf}), and each word in the casing that says
 * the most of those it and every name it covers write
 * ({@link withMostDetailedCasingOf}): "JOHN DOE" and "John Doe" are "John
 * Doe", whichever comes first. Of two names that cover each other,
 * the earlier stands. Each name covered, in order, is folded into the first
 * name that stands and still covers it once the names before it are folded
 * in; a name covered by two names that stand gives its prefixes and suffixes
 * to the first, and its casing to both. The names that stand are combined
 * again until none covers another, so combining them once more changes
 * nothing.
 *
 * @remarks
 * A name that stands keeps its `text` as written but for its casing, so
 * `text` may not mention a prefix or suffix folded into it. Covering is not transitive across
 * titles and generations: "John Smith" is covered by both "John Smith Jr"
 * and "John Smith Sr", which do not cover each other. A name covered that
 * no name standing covers once the others are folded in (one of them took a
 * title or generation it lacks) stands as well, in its own place. A name with no family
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
  const combined = Arr.sort(
    Arr.reduce<Placed<TName>, readonly Placed<TName>[]>(covered, standing, withCoveredNameFolded),
    Order.mapInput(Order.number, ({ index }: Placed<TName>) => index)
  ).map(({ name, index }) =>
    withMostDetailedCasingOf(
      name,
      names.filter((other) => isCoveredBy(other, names[index] ?? name))
    )
  )
  // A name that took a title or generation may now be covered by one that stands beside it.
  return combined.length === names.length ? combined : combinedNamesOf(combined)
}

export { combinedNamesOf, isCoveredBy, withDetailOf, withPrefixesAndSuffixesOf }
export type { Coverable }
