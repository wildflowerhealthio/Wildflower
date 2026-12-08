// oxlint-disable import/max-dependencies -- the sheet composes its sections over the review's values, each section a file of its own
import { IncomingRecord, PlanEntry, type RecordKey } from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import { Dialog } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, useRef } from 'react'

import { ChangedFields } from './changed-fields.tsx'
import { ExistingPicker } from './existing-picker.tsx'
import { OnImportChoice } from './on-import-choice.tsx'
import { ON_IMPORT_HEADING } from './plan-text.ts'
import { RecordSheetDetails } from './record-sheet-details.tsx'
import { RecordSheetHeading } from './record-sheet-heading.tsx'
import { RecordSheetSection } from './record-sheet-section.tsx'
import { ReferencedBy } from './referenced-by.tsx'
import { ReferencesMade } from './references-made.tsx'
import { ReferencingRecords } from './referencing-records.tsx'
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
 * (`OnImportChoice`); **Changed fields**, **Referencing records**,
 * **Referenced by** and **References**, each while it has something to
 * show (`RecordSheetSections`); and its Details (`RecordSheetDetails`).
 *
 * @remarks
 * What each section shows, and the existing-record picker its choice
 * opens, are read in the sheet's hook (`useRecordSheet`). The sheet shows
 * the picker after its own dialog, so the picker opens over the sheet.
 */
const RecordSheet = ({
  review,
  resolved,
  importInFlight,
  showRecord,
  onClosed,
}: RecordSheetProps): JSX.Element => {
  const titleRef = useRef<HTMLHeadingElement>(null)
  const { entry } = resolved
  const { readAt: now } = review
  const { sections, openPicker, picking, handleShowRecord } = useRecordSheet(
    titleRef,
    showRecord,
    review,
    resolved
  )
  return (
    <>
      <Dialog open onClose={onClosed} title={IncomingRecord.resourceTypeOf(entry.record)}>
        <div className={styles['record-sheet']}>
          <RecordSheetHeading ref={titleRef} title={sections.title} entry={entry} />
          <RecordSheetSection heading={ON_IMPORT_HEADING}>
            <OnImportChoice
              now={now}
              entry={entry}
              title={sections.title}
              {...sections.onImport}
              importInFlight={importInFlight}
              openPicker={openPicker}
            />
          </RecordSheetSection>
          {sections.changedFields.pipe(
            Option.map(({ possibleMerge, fieldsTaken }) => (
              <ChangedFields
                key="changed-fields"
                now={now}
                incoming={PlanEntry.reviewedResourceOf(entry)}
                possibleMerge={possibleMerge}
                fieldsTaken={fieldsTaken}
                recordKey={entry.record.key}
                importInFlight={importInFlight}
              />
            )),
            Option.getOrNull
          )}
          {sections.referencingRecords.pipe(
            Option.map(({ referrers, withoutLinkedPatient }) => (
              <ReferencingRecords
                key="referencing-records"
                title={sections.title}
                referrers={referrers}
                withoutLinkedPatient={withoutLinkedPatient}
              />
            )),
            Option.getOrNull
          )}
          {sections.referencedBy.pipe(
            Option.map((counts) => <ReferencedBy key="referenced-by" counts={counts} />),
            Option.getOrNull
          )}
          {sections.referencesMade.pipe(
            Option.map((references) => (
              <ReferencesMade
                key="references-made"
                references={references}
                showRecord={handleShowRecord}
              />
            )),
            Option.getOrNull
          )}
          <RecordSheetDetails literalReference={sections.literalReference} />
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
