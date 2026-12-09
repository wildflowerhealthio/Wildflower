// oxlint-disable import/max-dependencies -- the sheet lays out its heading, its six sections and the picker, each a file of its own
import { IncomingRecord, type RecordKey } from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import { Dialog } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import type { JSX } from 'react'

import { ExistingPicker } from '../existing-picker/existing-picker.tsx'
import type { ReferencedRecords } from '../wording/row-text.ts'
import { ChangedFieldsSection } from './changed-fields/changed-fields-section.tsx'
import { WrittenReferenceDetails } from './details/written-reference-details.tsx'
import { IncomingReferenceCountsSection } from './incoming-reference-counts/incoming-reference-counts-section.tsx'
import { OutgoingReferencesSection } from './outgoing-references/outgoing-references-section.tsx'
import { RecordChoiceSection } from './record-choice/record-choice-section.tsx'
import { RecordSheetHeading } from './record-sheet-heading.tsx'
import { StubbedReferrersSection } from './stubbed-referrers/stubbed-referrers-section.tsx'
import { useRecordSheet } from './use-record-sheet.ts'
import styles from './record-sheet.module.css'

/** What {@link RecordSheet} shows and does. */
interface RecordSheetProps {
  /** The review the record is read off. */
  readonly review: Review
  /** Every record of the review's resolution, titled once (`useReferencedRecords`). */
  readonly referencedRecords: ReferencedRecords
  /** The record the sheet is open for, as `review` resolves it. */
  readonly resolved: PlanResolution.ResolvedRecord
  /** Whether the write is in flight: no choice can be made until it settles. */
  readonly importInFlight: boolean
  /** Make the record under `key` the sheet's active record, in place of this one. */
  readonly switchActiveRecord: (key: RecordKey.Type) => void
  /**
   * The sheet has closed, by Escape, its × or its backdrop, and focus is
   * back on what opened it when that is still on the page: the opener
   * unmounts the sheet.
   */
  readonly onClosed: () => void
}

/**
 * The record sheet: everything about one record of the plan and its
 * choice, in a `Dialog` titled by the record's FHIR resource type. Top to
 * bottom: its heading (`RecordSheetHeading`); **On import**, its choice
 * (`RecordChoiceSection`); **Changed fields**, **Referencing records**,
 * **Referenced by** and **References**; and its Details
 * (`WrittenReferenceDetails`). Each section reads what it shows, and whether
 * it shows, in a hook of its own.
 *
 * @remarks
 * The page titles every record once (`useReferencedRecords`); the sheet's
 * hook (`useRecordSheet`) works out the record's referrers, which the
 * sections read, and the existing-record picker its choice opens. The sheet
 * shows the picker after its own dialog, so it opens over the sheet.
 */
const RecordSheet = ({
  review,
  referencedRecords,
  resolved,
  importInFlight,
  switchActiveRecord,
  onClosed,
}: RecordSheetProps): JSX.Element => {
  const {
    titleRef: recordSheetTitleRef,
    title: recordSheetTitle,
    referrers: recordReferrers,
    literalReference: recordLiteralReference,
    openExistingRecordPicker,
    existingRecordPicker,
    handleSwitchActiveRecord: handleFollowReference,
  } = useRecordSheet(switchActiveRecord, review, referencedRecords, resolved)
  return (
    <>
      <Dialog open onClose={onClosed} title={IncomingRecord.resourceTypeOf(resolved.entry.record)}>
        <div className={styles['record-sheet']}>
          <RecordSheetHeading
            ref={recordSheetTitleRef}
            title={recordSheetTitle}
            entry={resolved.entry}
          />
          <RecordChoiceSection
            review={review}
            resolved={resolved}
            title={recordSheetTitle}
            importInFlight={importInFlight}
            openExistingRecordPicker={openExistingRecordPicker}
          />
          <ChangedFieldsSection
            review={review}
            resolved={resolved}
            importInFlight={importInFlight}
          />
          <StubbedReferrersSection resolved={resolved} referrers={recordReferrers} />
          <IncomingReferenceCountsSection referrers={recordReferrers} />
          <OutgoingReferencesSection
            referencedRecords={referencedRecords}
            resolved={resolved}
            switchActiveRecord={handleFollowReference}
          />
          <WrittenReferenceDetails literalReference={recordLiteralReference} />
        </div>
      </Dialog>
      {existingRecordPicker.pipe(
        Option.map((pickerProps) => <ExistingPicker key="existing-picker" {...pickerProps} />),
        Option.getOrNull
      )}
    </>
  )
}

export { RecordSheet }
export type { RecordSheetProps }
