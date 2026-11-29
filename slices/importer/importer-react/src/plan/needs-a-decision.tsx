import { PlannedRecord, RecordReferences } from '@wildflowerhealthio/importer-core'
import type { JSX } from 'react'

import { useFilesRead } from '../import-state/use-files-read.ts'
import { useImportChoices } from '../import-state/use-import-choices.ts'
import { useImportWriting } from '../import-state/use-import-writing.ts'
import { useResolvedPlan } from '../import-state/use-resolved-plan.ts'

import { decisionCardDomId, recordKeyText } from './decision-card-ids.ts'
import { DecisionCard } from './decision-card.tsx'
import * as MergeDifferences from './merge-differences.ts'
import { CountLabel, NEEDS_A_DECISION_LINE } from './plan-text.ts'
import styles from './needs-a-decision.module.css'

/**
 * The records that need a decision, one card each in plan order, under the
 * heading and why they are asked about; nothing when no record needs one.
 * A record stays listed once it is decided. Each card's DOM id is the
 * record's index in the plan, which the import bar finds it by.
 */
const NeedsADecision = (): JSX.Element | null => {
  const { plan, possibleMerges } = useResolvedPlan()
  const { readAt } = useFilesRead()
  const { choose } = useImportChoices()
  const { isImporting } = useImportWriting()
  const records = plan.records.flatMap((planned, index) =>
    PlannedRecord.needsDecision(planned) ? [{ planned, index }] : []
  )
  if (records.length === 0) return null
  return (
    <section aria-label={CountLabel.NeedsDecision} className={styles['needs-a-decision']}>
      <div className={styles['needs-a-decision__heading']}>
        <h2 className={styles['needs-a-decision__title']}>{CountLabel.NeedsDecision}</h2>
        <p className={styles['needs-a-decision__line']}>{NEEDS_A_DECISION_LINE}</p>
      </div>
      {records.map(({ planned, index }) => {
        const { key } = planned.record
        return (
          <DecisionCard
            key={recordKeyText(key)}
            planned={planned}
            now={readAt}
            referrers={RecordReferences.referrersOf(plan.recordReferences, key).length}
            possibleMerges={MergeDifferences.possibleMergesOfRecord(possibleMerges, key)}
            domId={decisionCardDomId(index)}
            importing={isImporting}
            onChoose={choose}
          />
        )
      })}
    </section>
  )
}

export { NeedsADecision }
