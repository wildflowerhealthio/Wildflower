import type { BatchAsRead } from '@wildflowerhealthio/importer-core/domain'
import { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Array as Arr, Option, Struct } from 'effect'
import type { JSX } from 'react'

import {
  IMPORT_PLAN_KICKER,
  IMPORTING_PLAN_KICKER,
  isCountedOnSummaryCard,
  LABEL_WORDING,
  NEEDS_A_DECISION_HEADING,
  openLine,
  outsideSummaryCountsLine,
  summaryHeadingOf,
  SUMMARY_LABEL,
  summaryTitle,
} from '../wording/plan-text.ts'
import { useWriteInFlight } from '../write-in-flight-context.ts'
import * as SummaryFiles from './summary-files.ts'
import styles from './summary-card.module.css'

/** What {@link SummaryCard} shows. */
interface SummaryCardProps {
  /** The plan's counts, overall and per file set. */
  readonly totals: PlanTotals.Type
  /** The picked files as read, for the files no record came from. */
  readonly batch: BatchAsRead
  /** How many records a decision is waited on (`ImportPlan.keysToDecide`), said as open under Needs a decision. */
  readonly recordsToDecide: number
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
    <dt className={cn('text-label-2', styles['summary-card__label'])}>{label}</dt>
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
 * (live, so a screen reader hears that the write started; the step focus
 * at Writing says only "Import"),
 * how many records from how many files, what becomes of them
 * (New, Updated, Linked, Needs a decision, each record in one of the four
 * or in the line under them, a record that needs a decision counted there
 * alone), and one line per
 * file set, then one per picked file nothing was read from or skipped.
 */
const SummaryCard = ({ totals, batch, recordsToDecide }: SummaryCardProps): JSX.Element => {
  const writeInFlight = useWriteInFlight()
  const { overall } = totals
  const title = summaryTitle(
    PlanTotals.recordsOf(overall),
    SummaryFiles.pickedFileCountOf(totals, batch)
  )
  return (
    <section aria-label={SUMMARY_LABEL} className={styles['summary-card']}>
      <div className={styles['summary-card__heading']}>
        <span aria-live="polite" className={cn('text-label-2', styles['summary-card__kicker'])}>
          {writeInFlight ? IMPORTING_PLAN_KICKER : IMPORT_PLAN_KICKER}
        </span>
        <h2 className={styles['summary-card__title']}>{title}</h2>
      </div>
      <dl className={styles['summary-card__counts']}>
        {Arr.filter(Struct.keys(LABEL_WORDING), isCountedOnSummaryCard).map((label) => (
          <Count
            key={label}
            label={summaryHeadingOf(label)}
            count={overall.byLabelOutsideNeedsDecision[label]}
          />
        ))}
        <div
          className={cn(
            styles['summary-card__count'],
            recordsToDecide > 0 && styles['summary-card__count--open']
          )}
        >
          <dt className={cn('text-label-2', styles['summary-card__label'])}>
            {NEEDS_A_DECISION_HEADING}
          </dt>
          <dd className={styles['summary-card__number']}>{overall.needsDecision}</dd>
          {recordsToDecide > 0 ? (
            <dd className={styles['summary-card__open']}>{openLine(recordsToDecide)}</dd>
          ) : null}
        </div>
      </dl>
      {outsideSummaryCountsLine(overall).pipe(
        Option.map((line) => (
          <p key="outside-counts" className={styles['summary-card__outside-counts']}>
            {line}
          </p>
        )),
        Option.getOrNull
      )}
      <ul className={styles['summary-card__files']}>
        {SummaryFiles.fileLinesFromBatch(totals, batch).map(({ key, ...file }) => (
          <FileLine key={key} {...file} />
        ))}
      </ul>
    </section>
  )
}

export { SummaryCard }
