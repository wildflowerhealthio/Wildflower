import { Link } from '@tanstack/react-router'
import type { DerivationRead } from '@wildflowerhealthio/derivation-react'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Array as Arr, Option, pipe } from 'effect'
import type { JSX } from 'react'

import type { ShownRule } from '../../../rules.tsx'
import {
  observationOfValue,
  type PlanDay,
  PlanValue,
  planDaysOf,
  stateOf,
} from './rules/$rule/-plan-days.ts'
import {
  dayTextOf,
  periodTextOf,
  shortValueTextOf,
  valueNameOf,
} from './rules/$rule/-value-text.ts'
import styles from './-latest-day.module.css'

/** The newest day with a value the rule makes or keeps, and that day's first such value in the rule's order of codes. */
interface LatestDay {
  readonly day: string
  readonly value: PlanValue
}

/**
 * The newest day of `read` with a value that isn't withdrawn, and its first
 * such value, the rule's leading code first ("Night's sleep" before "Naps");
 * none when the rule has found nothing on any day.
 */
const latestDayOf = (rule: ShownRule, read: DerivationRead): Option.Option<LatestDay> =>
  Arr.findFirst(planDaysOf(rule.derivation, read).days, ({ day, values }: PlanDay) =>
    Arr.findFirst(values, (value) => stateOf(value) !== 'withdrawn').pipe(
      Option.map((value): LatestDay => ({ day, value }))
    )
  )

/**
 * Whether what the rule found on that day is saved, in words: saved as the
 * rule makes it, not saved yet, or saved saying something else.
 */
const savedLineOf: (value: PlanValue) => string = PlanValue.$match({
  Current: () => 'Saved in the record.',
  New: () => 'Found, not saved yet. Generate saves it.',
  Updated: () => 'Found; the saved value says something else. Generate updates it.',
  Withdrawn: () => 'Withdrawn: nothing supports it any more.',
})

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
          <p className={cn('text-body-3', styles['latest-day__saved'])}>{savedLineOf(value)}</p>
          <Link
            to="/patients/$patientId/rules/$rule/$day"
            params={{ patientId, rule: rule.slug, day }}
            className="text-body-3"
          >
            See this day
          </Link>
        </section>
      )
    }),
    Option.getOrElse(() => (
      <p key="none" className={cn('text-body-2', styles['latest-day__none'])}>
        No {rule.derivation.sourceNoun.plural} found in this record yet, so there is no day to show.
      </p>
    ))
  )
}

export { LatestDaySummary, latestDayOf }
