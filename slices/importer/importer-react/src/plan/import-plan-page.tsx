import type { FormatSettings } from '@wildflowerhealthio/importer-core/formats'
import type { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import type { WriteFailure } from '@wildflowerhealthio/importer-core/writing'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import type { Option } from 'effect'
import { type JSX, useRef } from 'react'

import type { ImportActions } from '../use-import-machine.ts'
import { DecidedAutomatically } from './decided-automatically.tsx'
import { ImportBar } from './import-bar.tsx'
import { NeedsADecision } from './needs-a-decision.tsx'
import { CANCEL_IMPORT_LABEL } from './plan-text.ts'
import { SummaryCard } from './summary-card.tsx'
import { useRecordSheet } from './use-record-sheet.tsx'
import styles from './import-plan-page.module.css'

/** What {@link ImportPlanPage} shows and does. */
interface ImportPlanPageProps {
  readonly review: Review
  /** Why the last write did not end in an import, when one was sent. */
  readonly writeFailure: Option.Option<WriteFailure.Type>
  /** Whether the write is in flight: there is no way to leave the page until it settles. */
  readonly importInFlight: boolean
  /** Every format's settings as the reviewer last set them. */
  readonly settings: FormatSettings
  /** Whether the plan shown was read under `settings`: Import waits while it is read again. */
  readonly settingsStatus: SettingsStatus
  /** How many of the reviewer's choices the last read again could not keep. */
  readonly choicesNotKept: number
  /** The import's actions. */
  readonly actions: ImportActions
}

/**
 * The import plan under review: the summary, the records that need a
 * decision, the import bar, the records decided automatically with each
 * file's Settings, and a way to cancel, in one column. While the
 * write is in flight there is no Cancel import, since the write lands
 * whatever the page shows. While the files are read again under changed
 * settings the plan under review stays and Import waits; settings that were
 * not applied, and choices a read again could not keep, are said above the
 * import bar. A row of the records decided automatically opens its record's
 * sheet, which the page holds and shows after its sections
 * (`useRecordSheet`); when the sheet closes and the row that opened it is
 * no longer shown, the Decided automatically heading takes focus.
 */
const ImportPlanPage = ({
  review,
  writeFailure,
  importInFlight,
  settings,
  settingsStatus,
  choicesNotKept,
  actions,
}: ImportPlanPageProps): JSX.Element => {
  const decidedAutomaticallyHeadingRef = useRef<HTMLHeadingElement>(null)
  const { openRecord, sheet } = useRecordSheet(
    actions.makeChoice,
    actions.pickExistingRecord,
    decidedAutomaticallyHeadingRef,
    importInFlight,
    review
  )
  return (
    <section aria-label="Import plan" className={styles['import-plan-page']}>
      <SummaryCard totals={review.totals} batchCopies={review.batchCopies} />
      <NeedsADecision
        review={review}
        importInFlight={importInFlight}
        makeChoice={actions.makeChoice}
        pickExistingRecord={actions.pickExistingRecord}
      />
      <ImportBar
        review={review}
        writeFailure={writeFailure}
        importInFlight={importInFlight}
        settingsStatus={settingsStatus}
        choicesNotKept={choicesNotKept}
        askToReadAgain={actions.askToReadAgain}
        askToImport={actions.askToImport}
      />
      <DecidedAutomatically
        review={review}
        importInFlight={importInFlight}
        settings={settings}
        actions={actions}
        headingRef={decidedAutomaticallyHeadingRef}
        openRecord={openRecord}
      />
      {importInFlight ? null : (
        <LinkButton className={styles['import-plan-page__cancel']} onClick={actions.startOver}>
          {CANCEL_IMPORT_LABEL}
        </LinkButton>
      )}
      {sheet}
    </section>
  )
}

export { ImportPlanPage }
export type { ImportPlanPageProps }
