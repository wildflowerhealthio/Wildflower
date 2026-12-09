import { GateCard, Notice } from '@wildflowerhealthio/react-tundraish'
import { Match } from 'effect'
import type { JSX } from 'react'

import { ImportActionsContext } from './plan/import-actions-context.ts'
import { ReviewedPlan } from './plan/reviewed-plan.tsx'
import {
  CHOOSE_OTHER_FILES_LABEL,
  READ_FAILED_MESSAGE,
  READING_MESSAGE,
} from './plan/wording/plan-text.ts'
import { formatRegistry } from './registry.ts'
import { ImportFilePicker } from './sources/import-file-picker/import-file-picker.tsx'
import { useImportMachine } from './use-import-machine.ts'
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

/**
 * The importer flow. Takes no props — it reads everything from router context.
 *
 * @remarks
 * It shows the import's phase: the picker at Picking; the reading gate at
 * Planning; the read-failed notice at Failed; the planned batch at
 * Reviewing, Writing and Done, under the import's actions
 * (`ImportActionsContext`), which it provides as `useImportMachine` returns
 * them: one object while the authed runner and the query client stay the
 * same, so a render of the screen gives a memoised row or card nothing new.
 */
const ImporterScreen = (): JSX.Element => {
  const { state, actions } = useImportMachine()
  const body = Match.value(state.phase).pipe(
    Match.tag('Picking', () => (
      <ImportFilePicker detectors={registeredDetectors} onPick={actions.pickFiles} />
    )),
    Match.tag('Planning', () => <GateCard title={READING_MESSAGE} />),
    Match.tag('Failed', () => (
      <Notice
        tone="danger"
        action={{ label: CHOOSE_OTHER_FILES_LABEL, onClick: actions.startOver }}
      >
        {READ_FAILED_MESSAGE}
      </Notice>
    )),
    Match.tag('Reviewing', 'Writing', 'Done', (phase) => (
      <ImportActionsContext value={actions}>
        <ReviewedPlan settings={state.settings} phase={phase} />
      </ImportActionsContext>
    )),
    Match.exhaustive
  )
  return <div className={styles['importer-screen']}>{body}</div>
}

export { ImporterScreen }
