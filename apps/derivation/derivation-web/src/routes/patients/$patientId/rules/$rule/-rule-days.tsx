import { unreadStoredCountOf } from '@wildflowerhealthio/derivation-react'
import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { Array as Arr, Option, pipe } from 'effect'
import { type JSX, useId } from 'react'

import { type ReadPlanReading, StaleRegion } from '../../-stale-region.tsx'
import { nothingOnAnyDaySentenceOf } from '../../-unread-saved.ts'
import type { ShownRule } from '../../../../../rules.tsx'
import { type DayFilter, DayFilterChoice } from './-day-filter-choice.tsx'
import { LeftOutSection } from './-left-out-section.tsx'
import { MonthTable } from './-month-table.tsx'
import { isDayWithValueIn, planDaysOf, planMonthsOf } from './-plan-days.ts'
import { UndatedValues } from './-undated-values.tsx'
import type { ValueState } from './-value-state.ts'
import type { RuleSearch } from './index.tsx'
import styles from './-rule-days.module.css'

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
  const { derivation } = rule
  const { days, undated } = planDaysOf(derivation, read)
  const dayFilter: DayFilter = search.state ?? 'all'
  const shownDays = dayFilter === 'all' ? days : days.filter(isDayWithValueIn(dayFilter))
  const months = planMonthsOf(shownDays)
  const shownIndex = pipe(
    Arr.findFirstIndex(months, ({ month }) => month === search.month),
    Option.getOrElse(() => 0)
  )
  const unreadSavedAnywhere = unreadStoredCountOf(derivation, patientId, read.stored, Option.none())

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
            <DayFilterChoice
              days={days}
              dayFilter={dayFilter}
              className={styles['rule-days__filter']}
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
                    unreadStoredCountOf(derivation, patientId, read.stored, Option.some([day]))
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
