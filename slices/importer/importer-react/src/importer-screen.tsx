import { GateCard, Notice } from '@wildflowerhealthio/react-tundraish'
import { Match } from 'effect'
import type { JSX } from 'react'

import { ImportStateProvider } from './import-state/import-state-provider.tsx'
import { ReviewStepsProvider } from './import-state/review-steps-provider.tsx'
import { useImportPhase } from './import-state/use-import-phase.ts'
import { useReadPicks } from './import-state/use-read-picks.ts'
import { useResolvedPlan } from './import-state/use-resolved-plan.ts'
import { ImportCompleteNotice } from './plan/import-complete-notice.tsx'
import { ImportPlanPage } from './plan/import-plan-page.tsx'
import { CHOOSE_OTHER_FILES_LABEL, READ_FAILED_MESSAGE, READING_MESSAGE } from './plan/plan-text.ts'
import { formatRegistry } from './registry.ts'
import { SourcePicker } from './sources/source-picker.tsx'
import styles from './importer-screen.module.css'

/**
 * The whole importer flow, top to bottom: choose files, read them into an
 * import plan against the existing records, review the plan, and write it as
 * one transaction.
 *
 * @remarks
 * The screen is the opt-in seam made visible: reading and planning only
 * search and read, and only the explicit Import writes. The slice owns every
 * level of this flow rather than the host app: an app mounts only this
 * screen. Mount it inside the host's router and `QueryClientProvider` — the
 * authed runner and the FHIR client both come from router context via
 * `fhir-r4-react`.
 *
 * @packageDocumentation
 */

/** The registered formats' detectors, in registry (priority) order. */
const registeredDetectors = Object.values(formatRegistry)

/** What was imported, and the way to import more files. */
const ImportedNotice = (): JSX.Element => {
  const { totals } = useResolvedPlan()
  const { startOver } = useImportPhase()
  return <ImportCompleteNotice totals={totals} onImportMore={startOver} />
}

/**
 * The step of the flow the import is at, one component per phase; what is
 * shown while there is a review is under a `ReviewStepsProvider`, one
 * element across reviewing and importing, so the page stays mounted.
 */
const ImporterFlow = (): JSX.Element => {
  const { phase, startOver } = useImportPhase()
  const read = useReadPicks()
  const body = Match.value(phase).pipe(
    Match.when('ChoosingFiles', () => (
      <SourcePicker detectors={registeredDetectors} onPick={read} />
    )),
    Match.when('Reading', () => <GateCard title={READING_MESSAGE} />),
    Match.when('ReadFailed', () => (
      <Notice tone="danger" action={{ label: CHOOSE_OTHER_FILES_LABEL, onClick: startOver }}>
        {READ_FAILED_MESSAGE}
      </Notice>
    )),
    Match.when('Reviewing', () => (
      <ReviewStepsProvider>
        <ImportPlanPage />
      </ReviewStepsProvider>
    )),
    Match.when('Importing', () => (
      <ReviewStepsProvider>
        <ImportPlanPage />
      </ReviewStepsProvider>
    )),
    Match.when('Imported', () => (
      <ReviewStepsProvider>
        <ImportedNotice />
      </ReviewStepsProvider>
    )),
    Match.exhaustive
  )
  return <div className={styles['importer-screen']}>{body}</div>
}

/**
 * The importer flow, over one import's state (`ImportStateProvider`). Takes
 * no props — it reads everything from router context.
 */
const ImporterScreen = (): JSX.Element => (
  <ImportStateProvider>
    <ImporterFlow />
  </ImportStateProvider>
)

export { ImporterScreen }
