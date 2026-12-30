import { Link } from '@tanstack/react-router'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Option } from 'effect'
import type { JSX } from 'react'

import { notSavedCellWordsOf } from '../../-unread-saved.ts'
import type { ShownRule } from '../../../../../rules.tsx'
import {
  codeIndexOf,
  idsOfValues,
  observationOfValue,
  type PlanDay,
  type PlanMonth,
  PlanValue,
} from './-plan-days.ts'
import { StateTag } from './-state-tag.tsx'
import { dayShortTextOf, monthTextOf, shortValueTextOf } from './-value-text.ts'
import styles from './-month-table.module.css'

/**
 * One value in a cell: what is saved, and what the rule makes now only where
 * it differs: "6 h 15 min → 8 h 8 min", "not saved → 7 h 2 min",
 * "7 h 15 min → withdrawn". An updated value that reads the same in a few
 * characters, its difference in another respect or past the minute, is
 * written once: "7 h 15 min, saved differently". A new value an entry on
 * the server that could not be read may be, by its id, says "may be saved →
 * 7 h 2 min".
 */
const cellTextOf = (
  unreadSavedAt: (ids: ReadonlyArray<string>) => number
): ((value: PlanValue) => string) =>
  PlanValue.$match({
    New: ({ made }) =>
      `${notSavedCellWordsOf(unreadSavedAt([made.observation.id]))} → ${shortValueTextOf(made.observation)}`,
    Updated: ({ stored, made }) => {
      const saved = shortValueTextOf(stored)
      const madeNow = shortValueTextOf(made.observation)
      return saved === madeNow ? `${saved}, saved differently` : `${saved} → ${madeNow}`
    },
    Withdrawn: ({ stored }) => `${shortValueTextOf(stored)} → withdrawn`,
    Current: ({ stored, made }) =>
      Option.match(made, { onNone: () => 'withdrawn', onSome: () => shortValueTextOf(stored) }),
  })

/**
 * One day's row: its date, a link to its page, as the row's header, its
 * state, then a cell per code holding every value under it that day, named
 * by its code for a narrow screen, where the row is a block of its own.
 */
const DayRow = ({
  rule,
  patientId,
  planDay,
  unreadSavedAt,
}: {
  readonly rule: ShownRule
  readonly patientId: string
  readonly planDay: PlanDay
  /** How many entries on the server that could not be read could be one of the values at some ids. */
  readonly unreadSavedAt: (ids: ReadonlyArray<string>) => number
}): JSX.Element => {
  const { derivation } = rule
  const valuesUnder = (codeIndex: number): ReadonlyArray<PlanValue> =>
    planDay.values.filter(
      (value) => codeIndexOf(derivation, observationOfValue(value)) === codeIndex
    )
  return (
    <tr role="row" className={styles['month-table__row']}>
      <th role="rowheader" scope="row">
        <Link
          to="/patients/$patientId/rules/$rule/$day"
          params={{ patientId, rule: rule.slug, day: planDay.day }}
        >
          {dayShortTextOf(planDay.day)}
        </Link>
      </th>
      <td role="cell">
        <StateTag
          state={planDay.state}
          mayBeSaved={unreadSavedAt(idsOfValues(planDay.values)) > 0}
        />
      </td>
      {derivation.derivedCodes.map(({ code, display }, codeIndex) => (
        <td key={code} role="cell" className={styles['month-table__value']} data-label={display}>
          {valuesUnder(codeIndex).map(cellTextOf(unreadSavedAt)).join(' · ')}
        </td>
      ))}
    </tr>
  )
}

/** The link to `month`'s page of days, keeping the filter. */
const MonthLink = ({
  month,
  label,
}: {
  readonly month: string
  readonly label: string
}): JSX.Element => (
  <Link from="/patients/$patientId/rules/$rule/" search={(previous) => ({ ...previous, month })}>
    {label}
  </Link>
)

/** One month's days as a table, with links to the months either side. */
const MonthTable = ({
  rule,
  patientId,
  shownMonth,
  later,
  earlier,
  unreadSavedAt,
}: {
  readonly rule: ShownRule
  readonly patientId: string
  readonly shownMonth: PlanMonth
  readonly later: Option.Option<PlanMonth>
  readonly earlier: Option.Option<PlanMonth>
  /** How many entries on the server that could not be read could be one of the values at some ids. */
  readonly unreadSavedAt: (ids: ReadonlyArray<string>) => number
}): JSX.Element => (
  <div className={styles['month-table']}>
    <nav aria-label="Months" className={cn('text-body-3', styles['month-table__months'])}>
      {later.pipe(
        Option.map(({ month }) => (
          <MonthLink key="later" month={month} label={`Later: ${monthTextOf(month)}`} />
        )),
        Option.getOrNull
      )}
      {earlier.pipe(
        Option.map(({ month }) => (
          <MonthLink key="earlier" month={month} label={`Earlier: ${monthTextOf(month)}`} />
        )),
        Option.getOrNull
      )}
    </nav>
    <div className={styles['month-table__scroller']}>
      <table role="table" className={cn('text-body-3', styles['month-table__table'])}>
        <caption className={cn('text-heading-1', styles['month-table__caption'])}>
          {monthTextOf(shownMonth.month)}
        </caption>
        <thead role="rowgroup" className={styles['month-table__head']}>
          <tr role="row">
            <th role="columnheader" scope="col">
              Day
            </th>
            <th role="columnheader" scope="col">
              State
            </th>
            {rule.derivation.derivedCodes.map(({ code, display }) => (
              <th key={code} role="columnheader" scope="col">
                {display}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {shownMonth.days.map((planDay) => (
            <DayRow
              key={planDay.day}
              rule={rule}
              patientId={patientId}
              planDay={planDay}
              unreadSavedAt={unreadSavedAt}
            />
          ))}
        </tbody>
      </table>
    </div>
  </div>
)

export { MonthTable }
