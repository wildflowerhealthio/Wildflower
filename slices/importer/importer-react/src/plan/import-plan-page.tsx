// oxlint-disable import/max-dependencies -- the page lays out its parts, each a file of its own, over the records titled once for them
import { ImportPlan, type RequestedSettings } from '@wildflowerhealthio/importer-core/domain'
import type { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import type { WriteFailure } from '@wildflowerhealthio/importer-core/writing'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import type { Option } from 'effect'
import { type JSX, useRef } from 'react'

import { AutomaticChoiceRecords } from './automatic-choice-records/automatic-choice-records.tsx'
import { DecodeDiagnosticsSection } from './decode-diagnostics-section/decode-diagnostics-section.tsx'
import { useImportActions } from './import-actions-context.ts'
import { ManualInspectionRecords } from './manual-inspection-records/manual-inspection-records.tsx'
import { RecordSheetHost } from './record-sheet/record-sheet-host.tsx'
import { SummaryCard } from './summary-card/summary-card.tsx'
import { usePlanPageMemo } from './use-plan-page-memo.ts'
import { useReferencedRecords } from './use-referenced-records.ts'
import { CANCEL_IMPORT_LABEL, IMPORT_PLAN_LABEL } from './wording/plan-text.ts'
import { WriteSection } from './write-bar/write-section.tsx'
import { useWriteInFlight } from './write-in-flight-context.ts'
import styles from './import-plan-page.module.css'

/** What {@link ImportPlanPage} shows and does. */
interface ImportPlanPageProps {
  readonly review: Review
  /** Why the last write did not end in an import, when one was sent. */
  readonly writeFailure: Option.Option<WriteFailure.Type>
  /** Each file set's settings as the reviewer last set them. */
  readonly requestedSettings: RequestedSettings.Type
  /** Whether the plan shown was read under `requestedSettings`: Import waits while it is read again. */
  readonly settingsStatus: SettingsStatus
  /** How many of the reviewer's choices the last read again could not carry over. */
  readonly choicesNotCarriedOver: number
  /** How many of the reviewer's edits the last read again did not carry over. */
  readonly editsNotCarriedOver: number
}

/**
 * The import plan under review: the summary, the records that need a
 * decision, the Import these records section, the records decided
 * automatically with each file set's Settings, the batch's decode
 * diagnostics, folded, and a way to cancel, in one column. While the write
 * is in flight there is no Cancel import, since the write lands whatever
 * the page shows. While the files are read again under changed settings
 * the plan under review stays and Import waits; a file set's
 * action-required notes, settings that were not applied, choices a read
 * again could not carry over, and edits it did not carry over, are said in the Import
 * these records section, above the write bar. A card of a record that
 * needs a decision and a row of a record decided automatically each open
 * their record's sheet, which the {@link RecordSheetHost} around them
 * holds and shows; when the sheet closes and the card or row that opened
 * it is no longer shown, the Decided automatically heading takes focus.
 */
const ImportPlanPage = ({
  review,
  writeFailure,
  requestedSettings,
  settingsStatus,
  choicesNotCarriedOver,
  editsNotCarriedOver,
}: ImportPlanPageProps): JSX.Element => {
  const writeInFlight = useWriteInFlight()
  const { startOver } = useImportActions()
  const automaticChoiceRecordsHeadingRef = useRef<HTMLHeadingElement>(null)
  const planPageMemo = usePlanPageMemo(review)
  const referencedRecords = useReferencedRecords(planPageMemo, review)
  const isReadingAgain = settingsStatus._tag === 'ReadingAgain'
  return (
    <section aria-label={IMPORT_PLAN_LABEL} className={styles['import-plan-page']}>
      <SummaryCard
        totals={review.totals}
        batch={review}
        decisionsToMake={ImportPlan.keysToDecide(review.plan).length}
      />
      <RecordSheetHost
        review={review}
        referencedRecords={referencedRecords}
        isReadingAgain={isReadingAgain}
        fallbackFocus={automaticChoiceRecordsHeadingRef}
      >
        <ManualInspectionRecords review={review} />
        <WriteSection
          review={review}
          writeFailure={writeFailure}
          settingsStatus={settingsStatus}
          choicesNotCarriedOver={choicesNotCarriedOver}
          editsNotCarriedOver={editsNotCarriedOver}
        />
        <AutomaticChoiceRecords
          review={review}
          planPageMemo={planPageMemo}
          referencedRecords={referencedRecords}
          requestedSettings={requestedSettings}
          headingRef={automaticChoiceRecordsHeadingRef}
        />
      </RecordSheetHost>
      <DecodeDiagnosticsSection batch={review} />
      {writeInFlight ? null : (
        <LinkButton className={styles['import-plan-page__cancel']} onClick={startOver}>
          {CANCEL_IMPORT_LABEL}
        </LinkButton>
      )}
    </section>
  )
}

export { ImportPlanPage }
