import { unreadStoredAtCountOf, unreadStoredCountOf } from '@wildflowerhealthio/derivation-react'
import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Array as Arr, Option } from 'effect'
import type { JSX } from 'react'

import { leftOutOfRecord } from '../../-left-out.ts'
import { type ReadPlanReading, StaleRegion } from '../../-stale-region.tsx'
import { nothingOnDaySentenceOf } from '../../-unread-saved.ts'
import type { ShownRule } from '../../../../../rules.tsx'
import { LeftOutOnDay } from './-left-out-on-day.tsx'
import { idsOfValues, observationOfValue, planDaysOf } from './-plan-days.ts'
import { StateTag } from './-state-tag.tsx'
import { ValueSection } from './-value-section.tsx'
import styles from './-day-values.module.css'

/**
 * One day of the patient's plan for `rule`: its state, each of its values
 * with what is behind it, then what was left out that bears on the day,
 * all in one region that is dimmed, and says so once, while
 * Generate saves or the record is read again.
 */
function DayValues({
  rule,
  patientId,
  fhirBaseUrl,
  read,
  day,
}: {
  readonly rule: ShownRule
  readonly patientId: string
  readonly fhirBaseUrl: FhirBaseUrl
  readonly read: ReadPlanReading
  readonly day: string
}): JSX.Element {
  const { derivation } = rule
  const planDay = Arr.findFirst(planDaysOf(derivation, read).days, (shown) => shown.day === day)
  const unreadSavedOnDayCount = unreadStoredCountOf(
    derivation,
    patientId,
    read.stored,
    Option.some([day])
  )
  return (
    <StaleRegion read={read}>
      <div className={styles['day-values']}>
        {planDay.pipe(
          Option.map(({ state, values }) => (
            <>
              <p className={cn('text-body-3', styles['day-values__state'])}>
                This day:{' '}
                <StateTag
                  state={state}
                  mayBeSaved={unreadStoredAtCountOf(read.stored, idsOfValues(values)) > 0}
                />
              </p>
              {values.map((value) => (
                <ValueSection
                  key={observationOfValue(value).id}
                  rule={rule}
                  patientId={patientId}
                  fhirBaseUrl={fhirBaseUrl}
                  read={read}
                  value={value}
                />
              ))}
            </>
          )),
          Option.getOrElse(() => (
            <p className={cn('text-body-3', styles['day-values__nothing'])}>
              {nothingOnDaySentenceOf(unreadSavedOnDayCount)}
            </p>
          ))
        )}
        <LeftOutOnDay
          derivation={derivation}
          leftOut={leftOutOfRecord(read, patientId)}
          day={day}
          className={styles['day-values__left-out']}
        />
      </div>
    </StaleRegion>
  )
}

export { DayValues }
