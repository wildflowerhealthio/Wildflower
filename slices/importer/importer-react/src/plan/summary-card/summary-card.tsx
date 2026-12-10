import type { BatchCopies } from '@wildflowerhealthio/importer-core/domain'
import { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { JSX } from 'react'

import {
  CountLabel,
  IMPORT_PLAN_KICKER,
  IMPORTING_PLAN_KICKER,
  openLine,
  summaryTitle,
} from '../wording/plan-text.ts'
import * as SummaryFiles from './summary-files.ts'
import styles from './summary-card.module.css'

/** What {@link SummaryCard} shows. */
interface SummaryCardProps {
  /** The plan's counts, overall and per file set. */
  readonly totals: PlanTotals.Type
  /** The picked files as read, for the files no record came from. */
  readonly batchCopies: BatchCopies
  /** Whether the plan's write is in flight, which the kicker says. */
  readonly writeInFlight: boolean
}

/** One of the card's four counts: its label and its number, shown number first. */
const Count = ({
  label,
  count,
}: {
  readonly label: string
  readonly count: number
}): JSX.Element => (
  <div className={styles['summary-card__count']}>
    <dt className={styles['summary-card__label']}>{label}</dt>
    <dd className={styles['summary-card__number']}>{count}</dd>
  </div>
)

/** One file's line: its title and what became of it, in red when nothing could be read from it. */
const FileLine = ({ title, line, failed }: Omit<SummaryFiles.FileLine, 'key'>): JSX.Element => (
  <li className={cn(styles['summary-card__file'], failed && styles['summary-card__file--failed'])}>
    <span className={styles['summary-card__file-title']}>{title}</span>
    <span className={styles['summary-card__file-line']}>{line}</span>
  </li>
)

/**
 * The top of the import plan: whether it is not imported yet or importing
 * (live, so a screen reader hears the write start once Import's focus is
 * gone),
 * how many records from how many files, what the plan does with them
 * (Create, Update, Link to existing, Needs a decision), and one line per
 * file set, then one per picked file nothing was read from.
 */
const SummaryCard = ({ totals, batchCopies, writeInFlight }: SummaryCardProps): JSX.Element => {
  const { overall } = totals
  const openCount = overall.byLabel.Open
  const title = summaryTitle(
    PlanTotals.recordsOf(overall),
    SummaryFiles.pickedFileCountOf(totals, batchCopies)
  )
  return (
    <section aria-label="Summary" className={styles['summary-card']}>
      <div className={styles['summary-card__heading']}>
        <span aria-live="polite" className={styles['summary-card__kicker']}>
          {writeInFlight ? IMPORTING_PLAN_KICKER : IMPORT_PLAN_KICKER}
        </span>
        <h2 className={styles['summary-card__title']}>{title}</h2>
      </div>
      <dl className={styles['summary-card__counts']}>
        <Count label={CountLabel.Create} count={overall.byLabel.Create} />
        <Count label={CountLabel.Update} count={overall.byLabel.Update} />
        <Count label={CountLabel.LinkToExisting} count={overall.byLabel.LinkToExisting} />
        <div
          className={cn(
            styles['summary-card__count'],
            openCount > 0 && styles['summary-card__count--open']
          )}
        >
          <dt className={styles['summary-card__label']}>{CountLabel.NeedsDecision}</dt>
          <dd className={styles['summary-card__number']}>{overall.needsDecision}</dd>
          {openCount > 0 ? (
            <dd className={styles['summary-card__open']}>{openLine(openCount)}</dd>
          ) : null}
        </div>
      </dl>
      <ul className={styles['summary-card__files']}>
        {SummaryFiles.fileLinesFromBatch(totals, batchCopies).map(({ key, ...file }) => (
          <FileLine key={key} {...file} />
        ))}
      </ul>
    </section>
  )
}

export { SummaryCard }
export type { SummaryCardProps }
