import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import { useFilesRead } from '../import-state/use-files-read.ts'
import { useImportPhase } from '../import-state/use-import-phase.ts'
import { useImportWriting } from '../import-state/use-import-writing.ts'
import { useResolvedPlan } from '../import-state/use-resolved-plan.ts'
import { DecidedAutomatically } from './decided-automatically.tsx'
import { ImportBar } from './import-bar.tsx'
import { NeedsADecision } from './needs-a-decision.tsx'
import { CANCEL_IMPORT_LABEL } from './plan-text.ts'
import { SummaryCard } from './summary-card.tsx'
import styles from './import-plan-page.module.css'

/** The summary of the plan under review and the files it was read from. */
const PlanSummary = (): JSX.Element => {
  const { totals } = useResolvedPlan()
  const { batchCopies } = useFilesRead()
  return <SummaryCard totals={totals} batchCopies={batchCopies} />
}

/**
 * The import plan under review: the summary, the records that need a
 * decision, the import bar, the records decided automatically with each
 * file's Settings, and a way to cancel, in one column. While the
 * write is in flight there is no Cancel import, since the write lands
 * whatever the page shows. While the files are read again under changed
 * settings the plan under review stays and Import waits; settings that were
 * not applied, and choices a read again could not keep, are said above the
 * import bar.
 *
 * @remarks
 * The page reads no step that a choice changes, so a choice renders again
 * only the parts that read the plan.
 */
const ImportPlanPage = (): JSX.Element => {
  const { isImporting } = useImportWriting()
  const { startOver } = useImportPhase()
  return (
    <section aria-label="Import plan" className={styles['import-plan-page']}>
      <PlanSummary />
      <NeedsADecision />
      <ImportBar />
      <DecidedAutomatically />
      {isImporting ? null : (
        <LinkButton className={styles['import-plan-page__cancel']} onClick={startOver}>
          {CANCEL_IMPORT_LABEL}
        </LinkButton>
      )}
    </section>
  )
}

export { ImportPlanPage }
