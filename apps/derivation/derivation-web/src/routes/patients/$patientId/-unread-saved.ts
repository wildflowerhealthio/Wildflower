import {
  type DerivationRead,
  unreadEntriesOf,
  unreadStoredCountOf,
} from '@wildflowerhealthio/derivation-react'
import type { Option } from 'effect'

import type { RuleAbout } from '../../../rules.tsx'

/**
 * How many entries among the values on the server could not be read and
 * could be a value of `days` (none: the whole record), by `derivation-react`'s
 * one count, the notice's. While it is above zero no page says a value is
 * not saved: what it reads as new may be current or updated.
 */
const unreadSavedInReadOf = (
  read: Pick<DerivationRead, 'stored'>,
  patientId: string,
  rule: Pick<RuleAbout, 'daysOf'>,
  days: Option.Option<ReadonlyArray<string>>
): number => unreadStoredCountOf(rule, patientId, read.stored, days)

/**
 * That `count` entries there could not be read and one may be `what`, in the
 * notice's words: "1 entry there could not be read and may be this value".
 */
const mayBeClauseOf = (count: number, what: string): string =>
  count === 1
    ? `${unreadEntriesOf(count)} and may be ${what}`
    : `${unreadEntriesOf(count)}, and one may be ${what}`

/**
 * What a page says of a value it reads as not saved: "Not saved." when the
 * values on the server were read whole; otherwise that it was not found, and
 * why it may still be there.
 */
const notSavedSentenceOf = (unreadCount: number): string =>
  unreadCount === 0
    ? 'Not saved.'
    : `Not found on the server; ${mayBeClauseOf(unreadCount, 'this value')}.`

/**
 * What a day with no value says: that nothing this rule saved is on it, or,
 * while entries on the server that could be of it could not be read, that
 * nothing was found for it.
 */
const nothingOnDaySentenceOf = (unreadCount: number): string =>
  unreadCount === 0
    ? 'Nothing is worked out for this day, and nothing this rule saved is on it.'
    : `Nothing is worked out for this day, and nothing this rule saved was found on the server for it; ${mayBeClauseOf(unreadCount, 'of this day')}.`

/** What a rule with no value on any day says, the whole record asked. */
const nothingOnAnyDaySentenceOf = (unreadCount: number): string =>
  unreadCount === 0
    ? 'Nothing is worked out for any day, and nothing this rule saved is on any day.'
    : `Nothing is worked out for any day, and nothing this rule saved was found on the server; ${unreadEntriesOf(unreadCount)}.`

/** A month cell's words for a value it reads as not saved: "not saved", or "may be saved". */
const notSavedCellWordsOf = (unreadCount: number): string =>
  unreadCount === 0 ? 'not saved' : 'may be saved'

export {
  nothingOnAnyDaySentenceOf,
  nothingOnDaySentenceOf,
  notSavedCellWordsOf,
  notSavedSentenceOf,
  unreadSavedInReadOf,
}
