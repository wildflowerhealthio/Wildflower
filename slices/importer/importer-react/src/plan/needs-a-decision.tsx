import { PlanEntry, RecordReferences } from '@wildflowerhealthio/importer-core/domain'
import { possibleMergesOfRecord, type Review } from '@wildflowerhealthio/importer-core/review'
import { type JSX, useRef } from 'react'

import type { ImportActions } from '../use-import-machine.ts'
import { decisionCardDomId, recordKeyText } from './decision-card-ids.ts'
import { DecisionCard } from './decision-card.tsx'
import { CountLabel, NEEDS_A_DECISION_LINE } from './plan-text.ts'
import { useExistingRecordPicking } from './use-existing-record-picking.tsx'
import styles from './needs-a-decision.module.css'

/** What {@link NeedsADecision} shows and does. */
interface NeedsADecisionProps {
  readonly review: Review
  /** Whether the write is in flight: no choice can be made until it settles. */
  readonly importInFlight: boolean
  readonly makeChoice: ImportActions['makeChoice']
  readonly pickExistingRecord: ImportActions['pickExistingRecord']
}

/**
 * The records that need a decision, one card each in plan order, under the
 * heading and why they are asked about; nothing when no record needs one.
 * A record stays listed once it is decided. Each card's DOM id is the
 * index of the record's entry in the plan, which the import bar finds it by.
 * The list holds which of its records the existing-record picker is open
 * for, and shows the picker after its cards (`useExistingRecordPicking`),
 * which it asks before it shows nothing, so a record that stops needing a
 * decision closes its picker for good.
 */
const NeedsADecision = ({
  review,
  importInFlight,
  makeChoice,
  pickExistingRecord,
}: NeedsADecisionProps): JSX.Element | null => {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const entries = review.plan.entries.flatMap((entry, index) =>
    PlanEntry.needsDecision(entry) ? [{ entry, index }] : []
  )
  const { openPicker, picker } = useExistingRecordPicking(
    pickExistingRecord,
    headingRef,
    review.readAt,
    review.plan,
    entries.map(({ entry }) => entry)
  )
  if (entries.length === 0) return null
  return (
    <section aria-label={CountLabel.NeedsDecision} className={styles['needs-a-decision']}>
      <div className={styles['needs-a-decision__heading']}>
        <h2 ref={headingRef} tabIndex={-1} className={styles['needs-a-decision__title']}>
          {CountLabel.NeedsDecision}
        </h2>
        <p className={styles['needs-a-decision__line']}>{NEEDS_A_DECISION_LINE}</p>
      </div>
      {entries.map(({ entry, index }) => {
        const { key } = entry.record
        return (
          <DecisionCard
            key={recordKeyText(key)}
            entry={entry}
            now={review.readAt}
            referrers={RecordReferences.referrersOf(review.plan.recordReferences, key).length}
            possibleMerges={possibleMergesOfRecord(review.possibleMerges, key)}
            domId={decisionCardDomId(index)}
            importInFlight={importInFlight}
            makeChoice={makeChoice}
            openPicker={openPicker}
          />
        )
      })}
      {picker}
    </section>
  )
}

export { NeedsADecision }
export type { NeedsADecisionProps }
