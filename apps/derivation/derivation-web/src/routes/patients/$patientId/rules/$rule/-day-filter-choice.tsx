import { useNavigate } from '@tanstack/react-router'
import { RadioGroup } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import { isDayWithValueIn, type PlanDay } from './-plan-days.ts'
import { STATES_WORST_FIRST, type ValueState } from './-value-state.ts'

/** Which days the table shows: every day, or the days with a value in one state. */
type DayFilter = 'all' | ValueState

/** Each filter's label but every day's, of days, as a count says it. */
const FILTER_LABELS: Readonly<Record<ValueState, string>> = {
  withdrawn: 'Days with a withdrawn value',
  updated: 'Days with an updated value',
  new: 'Days with a new value',
  current: 'Days with every value current',
}

/**
 * The choice of which of `days` the table shows, each option with how many
 * days it shows. A choice is written to the address (`state`) in place of
 * the current entry.
 */
const DayFilterChoice = ({
  days,
  dayFilter,
  className,
}: {
  readonly days: ReadonlyArray<PlanDay>
  readonly dayFilter: DayFilter
  readonly className: string
}): JSX.Element => {
  const navigate = useNavigate({ from: '/patients/$patientId/rules/$rule/' })
  return (
    <RadioGroup<DayFilter>
      name="day-filter"
      legend="Show"
      className={className}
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
  )
}

export { DayFilterChoice }
export type { DayFilter }
