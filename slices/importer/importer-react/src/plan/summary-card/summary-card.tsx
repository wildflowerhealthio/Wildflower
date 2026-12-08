import type { BatchCopies } from '@wildflowerhealthio/importer-core/domain'
import type { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Option } from 'effect'
import type { JSX } from 'react'

import { CountLabel, IMPORT_PLAN_KICKER } from '../wording/plan-text.ts'
import * as SummaryCardContent from './summary-card-content.ts'
import styles from './summary-card.module.css'

/** What {@link SummaryCard} shows. */
interface SummaryCardProps {
  /** The plan's counts, overall and per file set. */
  readonly totals: PlanTotals.Type
  /** The picked files as read, for the files no record came from. */
  readonly batchCopies: BatchCopies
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
const FileLine = ({
  title,
  line,
  failed,
}: Omit<SummaryCardContent.FileLine, 'key'>): JSX.Element => (
  <li className={cn(styles['summary-card__file'], failed && styles['summary-card__file--failed'])}>
    <span className={styles['summary-card__file-title']}>{title}</span>
    <span className={styles['summary-card__file-line']}>{line}</span>
  </li>
)

/**
 * The top of the import plan: how many records from how many files, what the
 * plan does with them (Create, Update, Link to existing, Needs a decision),
 * and one line per file set, then one per picked file nothing was read from.
 */
const SummaryCard = ({ totals, batchCopies }: SummaryCardProps): JSX.Element => {
  const content = SummaryCardContent.of(totals, batchCopies)
  return (
    <section aria-label="Summary" className={styles['summary-card']}>
      <div className={styles['summary-card__heading']}>
        <span className={styles['summary-card__kicker']}>{IMPORT_PLAN_KICKER}</span>
        <h2 className={styles['summary-card__title']}>{content.title}</h2>
      </div>
      <dl className={styles['summary-card__counts']}>
        <Count label={CountLabel.Create} count={content.create} />
        <Count label={CountLabel.Update} count={content.update} />
        <Count label={CountLabel.LinkToExisting} count={content.linkToExisting} />
        <div
          className={cn(
            styles['summary-card__count'],
            Option.isSome(content.open) && styles['summary-card__count--open']
          )}
        >
          <dt className={styles['summary-card__label']}>{CountLabel.NeedsDecision}</dt>
          <dd className={styles['summary-card__number']}>{content.needsDecision}</dd>
          {content.open.pipe(
            Option.map((line) => (
              <dd key="open" className={styles['summary-card__open']}>
                {line}
              </dd>
            )),
            Option.getOrNull
          )}
        </div>
      </dl>
      <ul className={styles['summary-card__files']}>
        {content.files.map(({ key, ...file }) => (
          <FileLine key={key} {...file} />
        ))}
      </ul>
    </section>
  )
}

export { SummaryCard }
export type { SummaryCardProps }
