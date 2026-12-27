import { Link } from '@tanstack/react-router'
import { Derivation } from '@wildflowerhealthio/derivation-core'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Array as Arr, Option } from 'effect'
import type { JSX } from 'react'

import { leftOutOfRecord } from '../../-left-out.ts'
import type { ShownRule } from '../../../../../rules.tsx'
import { LeftOutList } from './-left-out-list.tsx'
import { observationOfValue, planDaysOf } from './-plan-days.ts'
import { RuleHeading } from './-rule-heading.tsx'
import { type ReadPlanReading, StaleRegion } from './-stale-region.tsx'
import { StateTag } from './-state-tag.tsx'
import { ValueSection } from './-value-section.tsx'
import { dayTextOf } from './-value-text.ts'
import styles from './-day-values.module.css'

/**
 * One day of the patient's plan for `rule`: each of its values with what
 * is behind it, then the patient's sources left out that fall on the day.
 */
function DayValues({
  rule,
  patientId,
  read,
  day,
}: {
  readonly rule: ShownRule
  readonly patientId: string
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
    <>
      <RuleHeading rule={rule} title={dayTextOf(day)}>
        {planDay.pipe(
          Option.map(({ state }) => <StateTag key="state" state={state} />),
          Option.getOrNull
        )}
      </RuleHeading>
      <p className="text-body-3">
        <Link to="/patients/$patientId/rules/$rule" params={{ patientId, rule: rule.slug }}>
          Every day of {derivation.title}
        </Link>
      </p>
      <StaleRegion read={read}>
        {planDay.pipe(
          Option.map(({ values }) => (
            <div key="values" className={styles['day-values']}>
              {values.map((value) => (
                <ValueSection
                  key={observationOfValue(value).id}
                  rule={rule}
                  patientId={patientId}
                  value={value}
                  found={found}
                />
              ))}
            </div>
          )),
          Option.getOrElse(() => (
            <p className={cn('text-body-3', styles['day-values__nothing'])}>
              Nothing is worked out for this day, and nothing is saved for it.
            </p>
          ))
        )}
      </StaleRegion>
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
    </>
  )
}

export { DayValues }
