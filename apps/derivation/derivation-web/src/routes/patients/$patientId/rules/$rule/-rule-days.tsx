import { useNavigate } from '@tanstack/react-router'
import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { RadioGroup } from '@wildflowerhealthio/react-tundraish'
import { Array as Arr, Option, pipe } from 'effect'
import { type JSX, useId } from 'react'

import { type ReadPlanReading, StaleRegion } from '../../-stale-region.tsx'
import { nothingOnAnyDaySentenceOf, unreadSavedInReadOf } from '../../-unread-saved.ts'
import type { ShownRule } from '../../../../../rules.tsx'
import { LeftOutSection } from './-left-out-section.tsx'
import { MonthTable } from './-month-table.tsx'
import { isDayWithValueIn, planDaysOf, planMonthsOf } from './-plan-days.ts'
import { UndatedValues } from './-undated-values.tsx'
import { STATES_WORST_FIRST, type ValueState } from './-value-state.ts'
import type { RuleSearch } from './index.tsx'
import styles from './-rule-days.module.css'

/** Which days the table shows: every day, or the days with a value in one state. */
type DayFilter = 'all' | ValueState

/** Each filter's label but every day's, of days, as a count says it. */
const FILTER_LABELS: Readonly<Record<ValueState, string>> = {
  withdrawn: 'Days with a withdrawn value',
  updated: 'Days with an updated value',
  new: 'Days with a new value',
  current: 'Days with every value current',
}

/** What the table says in place of days when no day is among those a filter shows. */
const NONE_LINES: Readonly<Record<ValueState, string>> = {
  withdrawn: 'No day has a withdrawn value.',
  updated: 'No day has an updated value.',
  new: 'No day has a new value.',
  current: 'No day has every value current.',
}

/**
 * The patient's plan for `rule`, one month at a time, newest first, filtered
 * to the days with a value in one state, both from the address (`search`);
 * then the values on no day and what the reading left out. While Generate
 * saves or the record is read again, all of it is dimmed, and the page says
 * so once: the notice above, or a line of its own when the notice does not.
 */
function RuleDays({
  rule,
  patientId,
  fhirBaseUrl,
  read,
  search,
}: {
  readonly rule: ShownRule
  readonly patientId: string
  readonly fhirBaseUrl: FhirBaseUrl
  readonly read: ReadPlanReading
  readonly search: RuleSearch
}): JSX.Element {
  const headingId = useId()
  const navigate = useNavigate({ from: '/patients/$patientId/rules/$rule/' })
  const { derivation } = rule
  const { days, undated } = planDaysOf(derivation, read)
  const dayFilter: DayFilter = search.state ?? 'all'
  const shownDays = dayFilter === 'all' ? days : days.filter(isDayWithValueIn(dayFilter))
  const months = planMonthsOf(shownDays)
  const shownIndex = pipe(
    Arr.findFirstIndex(months, ({ month }) => month === search.month),
    Option.getOrElse(() => 0)
  )
  const unreadSavedAnywhere = unreadSavedInReadOf(read, patientId, derivation, Option.none())

  return (
    <StaleRegion read={read} besideNotice>
      <section aria-labelledby={headingId} className={styles['rule-days']}>
        <h3 id={headingId} className="text-heading-1">
          Days
        </h3>
        {days.length === 0 ? (
          <p className="text-body-3">{nothingOnAnyDaySentenceOf(unreadSavedAnywhere)}</p>
        ) : (
          <>
            <RadioGroup<DayFilter>
              name="day-filter"
              legend="Show"
              className={styles['rule-days__filter']}
              value={dayFilter}
              onChange={(picked) => {
                void navigate({
                  search: (previous) => ({
                    ...previous,
                    state: picked === 'all' ? undefined : picked,
                  }),
                  replace: true,
                })
              }}
              options={[
                { value: 'all', label: `All days (${String(days.length)})` },
                ...STATES_WORST_FIRST.map((state) => ({
                  value: state,
                  label: `${FILTER_LABELS[state]} (${String(days.filter(isDayWithValueIn(state)).length)})`,
                })),
              ]}
            />
            {pipe(
              Arr.get(months, shownIndex),
              Option.map((shownMonth) => (
                <MonthTable
                  key="month"
                  rule={rule}
                  patientId={patientId}
                  shownMonth={shownMonth}
                  later={Arr.get(months, shownIndex - 1)}
                  earlier={Arr.get(months, shownIndex + 1)}
                  unreadSavedOn={(day) =>
                    unreadSavedInReadOf(read, patientId, derivation, Option.some([day]))
                  }
                />
              )),
              Option.getOrElse(() => (
                <p key="none" className="text-body-3">
                  {dayFilter === 'all' ? '' : NONE_LINES[dayFilter]}
                </p>
              ))
            )}
          </>
        )}
      </section>
      {undated.length > 0 && (
        <UndatedValues
          rule={rule}
          patientId={patientId}
          fhirBaseUrl={fhirBaseUrl}
          read={read}
          undated={undated}
        />
      )}
      <LeftOutSection derivation={derivation} read={read} patientId={patientId} />
    </StaleRegion>
  )
}

export { RuleDays }
