import type { EntryOutcome } from '@wildflowerhealthio/fhir-r4/clients'
import { HttpStatus } from '@wildflowerhealthio/fhir-r4/http'
import { formatCount } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'
import type { JSX } from 'react'

import { type StatusGroup, statusGroupsOf } from './status-groups.ts'

import styles from './load-results.module.css'

/** Heading when every resource wrote. */
const COMPLETE_HEADING = 'Snapshot loaded'

/** Heading when some resources wrote and some did not. */
const PARTIAL_HEADING = 'Loaded with some failures'

/** Heading when the server refused every resource. */
const FAILED_HEADING = 'Nothing was loaded'

/** Heading when no resource is known to have written, and not every one was refused. */
const UNANSWERED_HEADING = 'The snapshot may not have loaded'

/** What to do about it: a snapshot's resources keep their ids, so a second load writes the same ones. */
const UNANSWERED_MESSAGE =
  'The server gave no clear answer, so these resources may or may not have been written. Load them again to make sure: the same resources are written over, not added twice.'

/**
 * Whether the server refused the resource: a `4xx`. A gateway answers a `5xx`
 * for a server that may have written it all the same.
 */
const isRefused = ({ status }: EntryOutcome.Type): boolean =>
  Option.exists(HttpStatus.codeOf(status), (code) => code >= 400 && code < 500)

/** One resource's `Type/id`, as the server addressed it. */
const targetLabel = (outcome: EntryOutcome.Type): string =>
  `${outcome.target.label}/${outcome.target.id}`

/** One resource's row: its `Type/id` and any diagnostics the server attached. */
const OutcomeRow = ({ outcome }: { readonly outcome: EntryOutcome.Type }): JSX.Element => (
  <li className={styles['load-results__row']}>
    <span className={styles['load-results__target']}>{targetLabel(outcome)}</span>
    {outcome.issues.length > 0 && (
      <ul className={styles['load-results__issues']}>
        {outcome.issues.map((issue) => (
          <li
            key={`${issue.severity}:${issue.code}:${issue.text}`}
            className={styles['load-results__issue']}
          >
            <span className={styles['load-results__issue-code']}>
              {issue.severity}
              {issue.code === '' ? '' : ` · ${issue.code}`}
            </span>
            {issue.text !== '' && <span>{issue.text}</span>}
          </li>
        ))}
      </ul>
    )}
  </li>
)

/** A status and its resources, folded away when it succeeded and open when it failed. */
const StatusSection = ({ group }: { readonly group: StatusGroup }): JSX.Element => {
  const ok = HttpStatus.lineIsSuccess(group.status)
  return (
    <details className={styles['load-results__section']} open={!ok} data-status-ok={ok}>
      <summary className={styles['load-results__summary']}>
        {group.status} · {formatCount(group.outcomes.length, 'resource')}
      </summary>
      <ul className={styles['load-results__rows']}>
        {group.outcomes.map((outcome) => (
          <OutcomeRow key={targetLabel(outcome)} outcome={outcome} />
        ))}
      </ul>
    </details>
  )
}

/** Props for {@link LoadResults}. */
interface LoadResultsProps {
  /** Every written resource's outcome. */
  readonly outcomes: readonly EntryOutcome.Type[]
  /** Called to put the results away and load again. */
  readonly onDone: () => void
}

/**
 * What a load wrote: how many resources the server accepted, or that it did
 * not say, and every resource grouped by the status it answered, failures
 * first with the server's own messages.
 */
const LoadResults = ({ outcomes, onDone }: LoadResultsProps): JSX.Element => {
  const written = outcomes.filter((outcome) => outcome.ok).length
  const wroteNothing = written === 0 && outcomes.length > 0
  const isUnanswered = wroteNothing && !outcomes.every(isRefused)
  const heading = ((): string => {
    if (isUnanswered) return UNANSWERED_HEADING
    if (wroteNothing) return FAILED_HEADING
    return written === outcomes.length ? COMPLETE_HEADING : PARTIAL_HEADING
  })()
  return (
    <section aria-label="Load results" className={styles['load-results']}>
      <h2 className="text-heading-5">{heading}</h2>
      <p role="status">
        {isUnanswered
          ? UNANSWERED_MESSAGE
          : `Wrote ${written} of ${formatCount(outcomes.length, 'resource')}.`}
      </p>
      <div className={styles['load-results__groups']}>
        {statusGroupsOf(outcomes).map((group) => (
          <StatusSection key={group.status} group={group} />
        ))}
      </div>
      <div>
        <button type="button" className="button-2" onClick={onDone}>
          Done
        </button>
      </div>
    </section>
  )
}

export {
  COMPLETE_HEADING,
  FAILED_HEADING,
  LoadResults,
  type LoadResultsProps,
  PARTIAL_HEADING,
  UNANSWERED_HEADING,
}
