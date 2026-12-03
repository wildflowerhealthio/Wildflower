import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  PlanEntry,
  type RecordChoice,
  type RecordKey,
  RecordReferences,
} from '@wildflowerhealthio/importer-core/domain'
import { possibleMergesOfRecord, type Review } from '@wildflowerhealthio/importer-core/review'
import type { JSX } from 'react'

import { decisionCardDomId, recordKeyText } from './decision-card-ids.ts'
import { DecisionCard } from './decision-card.tsx'
import { CountLabel, NEEDS_A_DECISION_LINE } from './plan-text.ts'
import styles from './needs-a-decision.module.css'

/** What {@link NeedsADecision} shows and does. */
interface NeedsADecisionProps {
  readonly review: Review
  /** Whether the write is in flight: no choice can be made until it settles. */
  readonly importing: boolean
  readonly onChoose: (keys: Iterable<RecordKey.Type>, choice: RecordChoice.Type) => void
  /** Merge the record under `key` into `existing`, an existing record the reviewer picked. */
  readonly onChooseExisting: (key: RecordKey.Type, existing: FhirResourceWithId) => void
}

/**
 * The records that need a decision, one card each in plan order, under the
 * heading and why they are asked about; nothing when no record needs one.
 * A record stays listed once it is decided. Each card's DOM id is the
 * index of the record's entry in the plan, which the import bar finds it by.
 */
const NeedsADecision = ({
  review,
  importing,
  onChoose,
  onChooseExisting,
}: NeedsADecisionProps): JSX.Element | null => {
  const entries = review.plan.entries.flatMap((entry, index) =>
    PlanEntry.needsDecision(entry) ? [{ entry, index }] : []
  )
  if (entries.length === 0) return null
  return (
    <section aria-label={CountLabel.NeedsDecision} className={styles['needs-a-decision']}>
      <div className={styles['needs-a-decision__heading']}>
        <h2 className={styles['needs-a-decision__title']}>{CountLabel.NeedsDecision}</h2>
        <p className={styles['needs-a-decision__line']}>{NEEDS_A_DECISION_LINE}</p>
      </div>
      {entries.map(({ entry, index }) => {
        const { key } = entry.record
        const handleChoose = (choice: RecordChoice.Type): void => {
          onChoose([key], choice)
        }
        const handleChooseExisting = (existing: FhirResourceWithId): void => {
          onChooseExisting(key, existing)
        }
        return (
          <DecisionCard
            key={recordKeyText(key)}
            entry={entry}
            now={review.readAt}
            referrers={RecordReferences.referrersOf(review.plan.recordReferences, key).length}
            possibleMerges={possibleMergesOfRecord(review.possibleMerges, key)}
            domId={decisionCardDomId(index)}
            importing={importing}
            plan={review.plan}
            onChoose={handleChoose}
            onChooseExisting={handleChooseExisting}
          />
        )
      })}
    </section>
  )
}

export { NeedsADecision }
export type { NeedsADecisionProps }
