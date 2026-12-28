import type { Derivation } from '@wildflowerhealthio/derivation-core'
import { Option, pipe, String as Str } from 'effect'

import { kindOf, periodOf } from './-source-words.ts'
import { timeWithYearTextOf } from './-value-text.ts'

/** Decode summaries whose cause is known, by the field they fail at, in plain words. */
const PLAIN_REASONS: ReadonlyMap<string, string> = new Map([
  ['effectivePeriod.end', 'it has no end time yet'],
])

/** Why a resource was left out, in plain words where the cause is known, else the decode's summary. */
const plainReasonOf = (summary: string): string =>
  pipe(
    Option.fromNullable(PLAIN_REASONS.get(summary.split(':')[0] ?? '')),
    Option.getOrElse(() => summary)
  )

/**
 * Which span a left-out resource is and why it was left out, in a line: its
 * kind and start, where it says them, then the reason in plain words:
 * "Sleeping, starting Mon 21 Dec 2026 22:15: it has no end time yet."
 */
const leftOutLineOf = ({ resource, summary }: Derivation.LeftOut): string => {
  const which = [
    Option.getOrNull(kindOf(resource)),
    pipe(
      periodOf(resource).start,
      Option.map((start) => `starting ${timeWithYearTextOf(start)}`),
      Option.getOrNull
    ),
  ].filter((part) => part !== null)
  const reason = plainReasonOf(summary)
  return which.length === 0 ? `${Str.capitalize(reason)}.` : `${which.join(', ')}: ${reason}.`
}

export { leftOutLineOf, plainReasonOf }
