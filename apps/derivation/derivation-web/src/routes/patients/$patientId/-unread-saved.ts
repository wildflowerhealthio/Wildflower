import { Derivation } from '@wildflowerhealthio/derivation-core'
import type { DerivationRead } from '@wildflowerhealthio/derivation-react'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { formatCount } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'

import type { RuleAbout } from '../../../rules.tsx'
import { type LeftOutOfRecord, leftOutOfRecord } from './-left-out.ts'

/**
 * How many saved entries could be the saved value of `days` but could not
 * be read: every entry among the saved values that did not decode at all,
 * which could be of any day, and the patient's saved values left out whose
 * days include one of `days` or that say no day. `days` none asks of the
 * whole record. While this is above zero no page may say a value is not
 * saved: what it reads as new may be current or updated.
 */
const unreadSavedCountOf = (
  leftOut: Pick<LeftOutOfRecord, 'ownStored' | 'undecodedStoredCount'>,
  daysOf: (resource: FhirResourceWithId) => ReadonlyArray<string>,
  days: Option.Option<ReadonlyArray<string>>
): number =>
  leftOut.undecodedStoredCount +
  leftOut.ownStored.filter(({ resource }) =>
    Option.match(days, {
      onNone: () => true,
      onSome: (asked) => {
        const its = daysOf(resource)
        return its.length === 0 || its.some((day) => asked.includes(day))
      },
    })
  ).length

/**
 * {@link unreadSavedCountOf} of `read`, a reading of `patientId`'s record by
 * `rule`, for `days` (none: the whole record), each a day in the rule's zone.
 */
const unreadSavedInReadOf = (
  read: Pick<DerivationRead, 'sources' | 'stored'>,
  patientId: string,
  rule: Pick<RuleAbout, 'daysOf'>,
  days: Option.Option<ReadonlyArray<string>>
): number =>
  unreadSavedCountOf(leftOutOfRecord(read, patientId), rule.daysOf(Derivation.ASSUMED_ZONE), days)

/**
 * The clause that says `count` entries on the server could not be read and
 * one may be `what`, in the notice's words: "1 entry on the server could not
 * be read and may be this value".
 */
const unreadEntriesClauseOf = (count: number, what: string): string =>
  count === 1
    ? `1 entry on the server could not be read and may be ${what}`
    : `${String(count)} entries on the server could not be read, and one may be ${what}`

/**
 * What a page says of a value it reads as not saved: "Not saved." when the
 * saved values were read whole; otherwise that it was not found, and why
 * it may still be there.
 */
const notSavedSentenceOf = (unreadCount: number): string =>
  unreadCount === 0
    ? 'Not saved.'
    : `Not found on the server; ${unreadEntriesClauseOf(unreadCount, 'this value')}.`

/**
 * What a day with no value says: that nothing this rule saved is on it, or,
 * while entries on the server that could be of it could not be read, that
 * nothing was found on it.
 */
const nothingOnDaySentenceOf = (unreadCount: number): string =>
  unreadCount === 0
    ? 'Nothing is worked out for this day, and nothing this rule saved is on it.'
    : `Nothing is worked out for this day, and nothing this rule saved was found on it; ${unreadEntriesClauseOf(unreadCount, 'of this day')}.`

/** What a rule with no value on any day says, the whole record asked. */
const nothingOnAnyDaySentenceOf = (unreadCount: number): string =>
  unreadCount === 0
    ? 'Nothing is worked out for any day, and nothing this rule saved is on any day.'
    : `Nothing is worked out for any day, and nothing this rule saved was found; ${formatCount(unreadCount, 'entry', 'entries')} on the server could not be read.`

/** A month cell's words for a value it reads as not saved: "not saved", or "may be saved". */
const notSavedCellWordsOf = (unreadCount: number): string =>
  unreadCount === 0 ? 'not saved' : 'may be saved'

export {
  nothingOnAnyDaySentenceOf,
  nothingOnDaySentenceOf,
  notSavedCellWordsOf,
  notSavedSentenceOf,
  unreadSavedCountOf,
  unreadSavedInReadOf,
}
