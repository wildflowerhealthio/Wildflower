import { Derivation } from '@wildflowerhealthio/derivation-core'
import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Array as Arr, Option } from 'effect'
import type { JSX } from 'react'

import { leftOutOfRecord } from '../../-left-out.ts'
import type { ShownRule } from '../../../../../rules.tsx'
import { LeftOutList } from './-left-out-list.tsx'
import { observationOfValue, planDaysOf } from './-plan-days.ts'
import { type ReadPlanReading, StaleRegion } from './-stale-region.tsx'
import { StateTag } from './-state-tag.tsx'
import { ValueSection } from './-value-section.tsx'
import styles from './-day-values.module.css'

/**
 * One day of the patient's plan for `rule`: its state, each of its values
 * with what is behind it, then the patient's sources left out that fall on
 * the day, all in one region that is dimmed, and says so once, while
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
  const daysOf = derivation.daysOf(Derivation.ASSUMED_ZONE)
  const { ownSources } = leftOutOfRecord(read, patientId)
  const leftOutOnDay = ownSources.filter(({ resource }) => daysOf(resource).includes(day))
  const found = [...read.sources.decoded, ...ownSources.map(({ resource }) => resource)]
  return (
    <StaleRegion read={read}>
      <div className={styles['day-values']}>
        {planDay.pipe(
          Option.map(({ state, values }) => (
            <>
              <p className={cn('text-body-3', styles['day-values__state'])}>
                This day: <StateTag state={state} />
              </p>
              {values.map((value) => (
                <ValueSection
                  key={observationOfValue(value).id}
                  rule={rule}
                  patientId={patientId}
                  fhirBaseUrl={fhirBaseUrl}
                  read={read}
                  value={value}
                  found={found}
                />
              ))}
            </>
          )),
          Option.getOrElse(() => (
            <p className={cn('text-body-3', styles['day-values__nothing'])}>
              Nothing is worked out for this day, and nothing is saved for it.
            </p>
          ))
        )}
        <section aria-label="Left out on this day" className={styles['day-values__left-out']}>
          <h3 className="text-heading-1">Left out on this day</h3>
          {leftOutOnDay.length === 0 ? (
            <p className="text-body-3">
              No {derivation.sourceNoun.plural} on this day were left out.
            </p>
          ) : (
            <LeftOutList leftOut={leftOutOnDay} />
          )}
        </section>
      </div>
    </StaleRegion>
  )
}

export { DayValues }
