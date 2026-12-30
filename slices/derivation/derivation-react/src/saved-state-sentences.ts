import { type Generation } from '@wildflowerhealthio/derivation-core'
import { formatCount, sentenceJoin } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'

import { unreadEntriesOf } from './unread-stored.ts'

/** The new and updated values, not yet saved: "4 new and 1 updated values are not yet saved to the server." */
const notYetSavedSentenceOf = (newCount: number, updated: number): Option.Option<string> =>
  Option.liftPredicate(newCount + updated, (count) => count > 0).pipe(
    Option.map(
      (count) =>
        `${sentenceJoin([
          ...(newCount === 0 ? [] : [`${String(newCount)} new`]),
          ...(updated === 0 ? [] : [`${String(updated)} updated`]),
        ])} ${count === 1 ? 'value is' : 'values are'} not yet saved to the server.`
    )
  )

/** New values not found among what was read on the server: "4 new values were not found on the server." */
const notFoundSentenceOf = (newCount: number): string =>
  `${formatCount(newCount, 'new value')} ${newCount === 1 ? 'was' : 'were'} not found on the server.`

/**
 * The entries that could not be read, after new values not found: one may
 * be one of them, and saving replaces it. "1 entry there could not be read;
 * if it is one of them, saving replaces it."
 */
const mayBeNewSentenceOf = (unreadCount: number, newCount: number): string =>
  `${unreadEntriesOf(unreadCount)}; if ${unreadCount === 1 ? 'it is' : 'any is'} ${
    newCount === 1 ? 'that value' : 'one of them'
  }, saving replaces it.`

/**
 * The entries that could not be read when none of them can be a new value:
 * only that they could not be read.
 */
const unreadSentenceOf = (unreadCount: number): string =>
  `${formatCount(unreadCount, 'entry', 'entries')} among the values on the server could not be read.`

/** Entries among the values on the server that could not be read, as the notice counts them. */
interface UnreadStored {
  /** The patient's own, of any day. */
  readonly inRecordCount: number
  /** Those that could be a new value, by its id or naming no Observation id. */
  readonly atNewValuesCount: number
  /** The new values one of them could be. */
  readonly newMayBeSavedCount: number
}

/**
 * What the notice says of the plan's new and updated values, as one line,
 * and of the entries among the values on the server that could not be read;
 * none when there is nothing to say. A new value one of them could be is
 * only not found, and the sentence about them counts only those that could
 * be one; every other new value and every updated value is not yet saved
 * whatever. Withdrawn values have a sentence of their own.
 */
const savedStateLineOf = (
  { new: newCount, updated }: Generation.Counts,
  { inRecordCount, atNewValuesCount, newMayBeSavedCount }: UnreadStored
): Option.Option<string> => {
  if (inRecordCount === 0 && atNewValuesCount === 0) return notYetSavedSentenceOf(newCount, updated)
  const notYetSaved = Option.toArray(notYetSavedSentenceOf(newCount - newMayBeSavedCount, updated))
  return Option.some(
    (newMayBeSavedCount === 0
      ? [unreadSentenceOf(inRecordCount), ...notYetSaved]
      : [
          notFoundSentenceOf(newMayBeSavedCount),
          mayBeNewSentenceOf(atNewValuesCount, newMayBeSavedCount),
          ...notYetSaved,
        ]
    ).join(' ')
  )
}

export { savedStateLineOf }
export type { UnreadStored }
