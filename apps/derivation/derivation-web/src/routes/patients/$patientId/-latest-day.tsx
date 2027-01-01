import { Link } from '@tanstack/react-router'
import { type DerivationRead, unreadStoredAtCountOf } from '@wildflowerhealthio/derivation-react'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Array as Arr, Match, Option, pipe } from 'effect'
import type { JSX } from 'react'

import type { ShownRule } from '../../../rules.tsx'
import { notSavedSentenceOf } from './-unread-saved.ts'
import {
  codeIndexOf,
  idsOfValues,
  madeOf,
  observationOfValue,
  type PlanDay,
  type PlanValue,
  planDaysOf,
} from './rules/$rule/-plan-days.ts'
import {
  dayTextOf,
  periodTextOf,
  shortValueTextOf,
  valueNameOf,
} from './rules/$rule/-value-text.ts'
import styles from './-latest-day.module.css'

/** A value the rule makes now: new, updated, or current and still made. */
type MadeValue = Exclude<PlanValue, { readonly _tag: 'Withdrawn' }>

/** The day a summary is of, and the value of that day it says. */
interface LatestDay {
  readonly day: string
  readonly value: MadeValue
}

const isMadeNow = (value: PlanValue): value is MadeValue => Option.isSome(madeOf(value))

/**
 * The newest day on which the rule makes its leading value now (for Sleep
 * each day, the night's sleep), with that value; else the newest day on
 * which it makes any value, with the first in the rule's order of codes.
 * A value withdrawn, or saved as withdrawn, is never one. None when the
 * rule makes nothing on any day.
 */
const latestDayOf = (rule: ShownRule, read: DerivationRead): Option.Option<LatestDay> => {
  const days = planDaysOf(rule.derivation, read).days
  const madeOn = (
    { day, values }: PlanDay,
    isShown: (value: MadeValue) => boolean
  ): Option.Option<LatestDay> =>
    Arr.findFirst(values, (value): value is MadeValue => isMadeNow(value) && isShown(value)).pipe(
      Option.map((value): LatestDay => ({ day, value }))
    )
  return Arr.findFirst(days, (planDay) =>
    madeOn(planDay, (value) => codeIndexOf(rule.derivation, observationOfValue(value)) === 0)
  ).pipe(Option.orElse(() => Arr.findFirst(days, (planDay) => madeOn(planDay, () => true))))
}

/**
 * Whether what the rule found is saved, in words: saved as the rule makes
 * it; not saved yet, or, while saved entries that may be it could not be
 * read, not found; or saved differently (its hours, or only its sources or
 * status). What to do about it, and whether Generate can, is the notice's.
 */
const savedLineOf = (value: MadeValue, unreadCount: number): string =>
  Match.value(value).pipe(
    Match.tag('Current', () => 'Saved in the record.'),
    Match.tag('New', () =>
      unreadCount === 0 ? 'Found, not saved yet.' : `Found. ${notSavedSentenceOf(unreadCount)}`
    ),
    Match.tag('Updated', () => 'Found; saved differently.'),
    Match.exhaustive
  )

/**
 * The rule's newest day in words, above its counts: which day, what it
 * found then ("Night's sleep: 7 h 12 min, Wed 30 Dec 23:00 to Thu 31 Dec
 * 06:42"), whether that is saved, and a link to the day. Before Generate it
 * says what the rule found; after, that it is saved. With nothing found it
 * says so, never a zero.
 */
function LatestDaySummary({
  rule,
  patientId,
  read,
}: {
  readonly rule: ShownRule
  readonly patientId: string
  readonly read: DerivationRead
}): JSX.Element {
  return pipe(
    latestDayOf(rule, read),
    Option.map(({ day, value }) => {
      const observation = observationOfValue(value)
      return (
        <section
          key="latest"
          className={styles['latest-day']}
          aria-labelledby={`latest-day-${rule.slug}`}
        >
          <h3
            id={`latest-day-${rule.slug}`}
            className={cn('text-label-3', styles['latest-day__heading'])}
          >
            Most recent day: {dayTextOf(day)}
          </h3>
          {/* One paragraph, so a screen reader hears it as one line: the value
           * large, its period on a line of its own beneath. */}
          <p className={styles['latest-day__value']}>
            <span className="text-heading-2">
              {valueNameOf(observation)}: {shortValueTextOf(observation)}
            </span>
            <span className="sr-only">, </span>
            <span className={cn('text-body-3', styles['latest-day__period'])}>
              {periodTextOf(observation.effectivePeriod ?? null)}
            </span>
          </p>
          <p className={cn('text-body-3', styles['latest-day__saved'])}>
            {savedLineOf(value, unreadStoredAtCountOf(read.stored, idsOfValues([value])))}
          </p>
          <Link
            to="/patients/$patientId/rules/$rule/$day"
            params={{ patientId, rule: rule.slug, day }}
            className="text-body-3"
          >
            See {dayTextOf(day)}
          </Link>
        </section>
      )
    }),
    Option.getOrElse(() => (
      <p key="none" className={cn('text-body-2', styles['latest-day__none'])}>
        Nothing is worked out for any day yet.
      </p>
    ))
  )
}

export { LatestDaySummary }
