// oxlint-disable import/max-dependencies -- the page lays out its parts, each a file of its own, over the records titled once for them
import type { FormatSettings } from '@wildflowerhealthio/importer-core/formats'
import type { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import type { WriteFailure } from '@wildflowerhealthio/importer-core/writing'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, useRef } from 'react'

import { AutomaticChoiceRecords } from './automatic-choice-records/automatic-choice-records.tsx'
import { ChoiceChangeConfirmHost } from './choice-change-confirm/index.ts'
import { useImportActions } from './import-actions-context.ts'
import { ManualInspectionRecords } from './manual-inspection-records/manual-inspection-records.tsx'
import { RecordSheetHost } from './record-sheet/record-sheet-host.tsx'
import { SummaryCard } from './summary-card/summary-card.tsx'
import { useReferencedRecords } from './use-referenced-records.ts'
import { CANCEL_IMPORT_LABEL } from './wording/plan-text.ts'
import { ChoicesNotKeptLine } from './write-bar/choices-not-kept-line.tsx'
import { EditsNotKeptLine } from './write-bar/edits-not-kept-line.tsx'
import { SettingsNotAppliedNotice } from './write-bar/settings-not-applied-notice.tsx'
import { WriteBar } from './write-bar/write-bar.tsx'
import { WriteFailureNotice } from './write-bar/write-failure-notice.tsx'
import styles from './import-plan-page.module.css'

/** What {@link ImportPlanPage} shows and does. */
interface ImportPlanPageProps {
  readonly review: Review
  /** Why the last write did not end in an import, when one was sent. */
  readonly writeFailure: Option.Option<WriteFailure.Type>
  /** Whether the write is in flight: there is no way to leave the page until it settles. */
  readonly writeInFlight: boolean
  /** Every format's settings as the reviewer last set them. */
  readonly settings: FormatSettings
  /** Whether the plan shown was read under `settings`: Import waits while it is read again. */
  readonly settingsStatus: SettingsStatus
  /** How many of the reviewer's choices the last read again could not keep. */
  readonly choicesNotKept: number
  /** How many of the reviewer's edits the last read again did not keep. */
  readonly editsNotKept: number
}

/**
 * The import plan under review: the summary, the records that need a
 * decision, the write bar, the records decided automatically with each
 * file's Settings, and a way to cancel, in one column. While the
 * write is in flight there is no Cancel import, since the write lands
 * whatever the page shows. While the files are read again under changed
 * settings the plan under review stays and Import waits; settings that were
 * not applied, choices a read again could not keep, and edits it did not
 * keep, are said above the write bar. A row of the records decided
 * automatically opens its record's sheet, which the {@link RecordSheetHost} around them holds and shows;
 * when the sheet closes and the row that opened it is no longer shown, the
 * Decided automatically heading takes focus. Every control on it that
 * changes a choice asks first when the change removes edits, through the
 * {@link ChoiceChangeConfirmHost} around the page.
 */
const ImportPlanPage = ({
  review,
  writeFailure,
  writeInFlight,
  settings,
  settingsStatus,
  choicesNotKept,
  editsNotKept,
}: ImportPlanPageProps): JSX.Element => {
  const { startOver } = useImportActions()
  const automaticChoiceRecordsHeadingRef = useRef<HTMLHeadingElement>(null)
  const referencedRecords = useReferencedRecords(review)
  const isReadingAgain = settingsStatus._tag === 'ReadingAgain'
  return (
    <section aria-label="Import plan" className={styles['import-plan-page']}>
      <ChoiceChangeConfirmHost plan={review.plan}>
        <SummaryCard totals={review.totals} batchCopies={review.batchCopies} />
        <ManualInspectionRecords review={review} writeInFlight={writeInFlight} />
        {writeFailure.pipe(
          Option.map((failure) => <WriteFailureNotice key="write-failure" failure={failure} />),
          Option.getOrNull
        )}
        <SettingsNotAppliedNotice settingsStatus={settingsStatus} />
        <ChoicesNotKeptLine choicesNotKept={choicesNotKept} />
        <EditsNotKeptLine editsNotKept={editsNotKept} />
        <WriteBar review={review} writeInFlight={writeInFlight} settingsStatus={settingsStatus} />
        <RecordSheetHost
          review={review}
          referencedRecords={referencedRecords}
          writeInFlight={writeInFlight}
          isReadingAgain={isReadingAgain}
          fallbackFocus={automaticChoiceRecordsHeadingRef}
        >
          <AutomaticChoiceRecords
            review={review}
            referencedRecords={referencedRecords}
            writeInFlight={writeInFlight}
            settings={settings}
            headingRef={automaticChoiceRecordsHeadingRef}
          />
        </RecordSheetHost>
      </ChoiceChangeConfirmHost>
      {writeInFlight ? null : (
        <LinkButton className={styles['import-plan-page__cancel']} onClick={startOver}>
          {CANCEL_IMPORT_LABEL}
        </LinkButton>
      )}
    </section>
  )
}

export { ImportPlanPage }
export type { ImportPlanPageProps }
