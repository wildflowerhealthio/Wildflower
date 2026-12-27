import { Link } from '@tanstack/react-router'
import { DerivationPlanReading, type DerivationRead } from '@wildflowerhealthio/derivation-react'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { LoadingLine } from '@wildflowerhealthio/smart-app-react'
import { Option, String as Str } from 'effect'
import type { JSX } from 'react'

import type { ShownRule } from '../../../rules.tsx'
import { leftOutOfRecord } from './-left-out.ts'
import { newMayBeSavedSentenceOf, unreadSavedInReadOf } from './-unread-saved.ts'
import { StaleRegion } from './rules/$rule/-stale-region.tsx'
import styles from './-rule-summary.module.css'

/** One count of {@link RuleCounts}: its label, and how many. */
interface Count {
  readonly label: string
  readonly count: number
}

/**
 * The counts of `read`: its plan's new, updated, withdrawn and current
 * values, and the patient's sources it left out, with the entries found
 * among them that did not decode at all, as its label says.
 */
const countsOf = (
  read: DerivationRead,
  patientId: string,
  rule: ShownRule
): ReadonlyArray<Count> => {
  const leftOut = leftOutOfRecord(read, patientId)
  return [
    { label: 'New values', count: read.plan.new.length },
    { label: 'Updated values', count: read.plan.updated.length },
    { label: 'Withdrawn values', count: read.plan.orphaned.length },
    { label: 'Current values', count: read.plan.current.length },
    {
      label: `${Str.capitalize(rule.derivation.sourceNoun.plural)} left out or unreadable`,
      count: leftOut.ownSources.length + leftOut.undecodedSourceCount,
    },
  ]
}

/** The counts of a read plan, as a list of terms. */
const RuleCounts = ({
  title,
  counts,
}: {
  readonly title: string
  readonly counts: ReadonlyArray<Count>
}): JSX.Element => (
  <dl className={styles['rule-summary__counts']} aria-label={`Counts of ${title}`}>
    {counts.map(({ label, count }) => (
      <div key={label} className={styles['rule-summary__count']}>
        <dt className="text-label-3">{label}</dt>
        <dd className={cn('text-heading-5', styles['rule-summary__number'])}>{count}</dd>
      </div>
    ))}
  </dl>
)

/**
 * The counts of the patient's reading of `rule`, once it is read, and, when
 * saved entries could not be read, that some new values may already be
 * saved: dimmed
 * while Generate saves or the record is read again, which the notice below
 * says, or a line above them when it does not.
 */
const RuleCountsOfReading = ({
  rule,
  patientId,
  reading,
}: {
  readonly rule: ShownRule
  readonly patientId: string
  readonly reading: DerivationPlanReading
}): JSX.Element | null => {
  if (DerivationPlanReading.$is('Reading')(reading)) {
    return <LoadingLine subject={rule.derivation.title} />
  }
  if (DerivationPlanReading.$is('Unreadable')(reading)) return null
  const unreadSaved = unreadSavedInReadOf(reading, patientId, rule.derivation, Option.none())
  return (
    <StaleRegion read={reading} besideNotice>
      <RuleCounts title={rule.derivation.title} counts={countsOf(reading, patientId, rule)} />
      {unreadSaved > 0 && reading.plan.new.length > 0 && (
        <p className={cn('text-body-3', styles['rule-summary__doubt'])}>
          {newMayBeSavedSentenceOf(unreadSaved)}
        </p>
      )}
    </StaleRegion>
  )
}

/**
 * One rule on the rules page: its title, linking to its days, its version,
 * the counts of the patient's values, and `derivation-react`'s notice, which
 * says what Generate would save, why it is withheld, and what it did. While
 * the record cannot be read, the notice says so.
 */
function RuleSummary({
  rule,
  patientId,
}: {
  readonly rule: ShownRule
  readonly patientId: string
}): JSX.Element {
  const { Notice, PlanReading, derivation } = rule
  return (
    <article className={styles['rule-summary']}>
      <h2 className={cn('text-heading-2', styles['rule-summary__title'])}>
        <Link to="/patients/$patientId/rules/$rule" params={{ patientId, rule: rule.slug }}>
          {derivation.title}
        </Link>
      </h2>
      <p className={cn('text-body-3', styles['rule-summary__version'])}>
        Version {derivation.version}
      </p>
      <PlanReading patientId={patientId}>
        {(reading) => <RuleCountsOfReading rule={rule} patientId={patientId} reading={reading} />}
      </PlanReading>
      <Notice patientId={patientId} titleShownAbove />
    </article>
  )
}

export { RuleSummary }
