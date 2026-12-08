import { IncomingRecord, type RecordKey } from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import { Dialog } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import type { JSX } from 'react'

import { ExistingPicker } from '../existing-picker/existing-picker.tsx'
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
  /** The record the sheet is open for, as `review` resolves it. */
  readonly resolved: PlanResolution.ResolvedRecord
  /** Whether the write is in flight: no choice can be made until it settles. */
  readonly importInFlight: boolean
  /** Show the record under `key` in the sheet, in place of this one. */
  readonly showRecord: (key: RecordKey.Type) => void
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
 * The sheet's hook (`useRecordSheet`) works out once the references the
 * sections read, and the existing-record picker its choice opens; the sheet
 * shows the picker after its own dialog, so it opens over the sheet.
 */
const RecordSheet = ({
  review,
  resolved,
  importInFlight,
  showRecord,
  onClosed,
}: RecordSheetProps): JSX.Element => {
  const {
    titleRef,
    title,
    referencedRecords,
    referrers,
    literalReference,
    openPicker,
    picking,
    handleShowRecord,
  } = useRecordSheet(showRecord, review, resolved)
  return (
    <>
      <Dialog open onClose={onClosed} title={IncomingRecord.resourceTypeOf(resolved.entry.record)}>
        <div className={styles['record-sheet']}>
          <RecordSheetHeading ref={titleRef} title={title} entry={resolved.entry} />
          <RecordChoiceSection
            review={review}
            resolved={resolved}
            title={title}
            importInFlight={importInFlight}
            openPicker={openPicker}
          />
          <ChangedFieldsSection
            review={review}
            resolved={resolved}
            importInFlight={importInFlight}
          />
          <StubbedReferrersSection resolved={resolved} referrers={referrers} />
          <IncomingReferenceCountsSection referrers={referrers} />
          <OutgoingReferencesSection
            referencedRecords={referencedRecords}
            resolved={resolved}
            showRecord={handleShowRecord}
          />
          <WrittenReferenceDetails literalReference={literalReference} />
        </div>
      </Dialog>
      {picking.pipe(
        Option.map((pickerProps) => <ExistingPicker key="existing-picker" {...pickerProps} />),
        Option.getOrNull
      )}
    </>
  )
}

export { RecordSheet }
export type { RecordSheetProps }
