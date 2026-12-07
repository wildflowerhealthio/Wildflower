// oxlint-disable import/max-dependencies -- the sheet composes its sections over the review's values, each section a file of its own
import {
  IncomingRecord,
  PlanEntry,
  RecordReferences,
} from '@wildflowerhealthio/importer-core/domain'
import {
  type PlanResolution,
  possibleMergesOfRecord,
  type Review,
} from '@wildflowerhealthio/importer-core/review'
import { Chip, Dialog } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, useRef } from 'react'

import type { ImportActions } from '../use-import-machine.ts'
import { OnImportChoice } from './on-import-choice.tsx'
import * as PlanSections from './plan-sections.ts'
import { CHANGED_CHIP, ON_IMPORT_HEADING } from './plan-text.ts'
import * as ReasonTag from './reason-tag.ts'
import { RecordSheetDetails } from './record-sheet-details.tsx'
import { RecordSheetSection } from './record-sheet-section.tsx'
import * as RecordText from './record-text.ts'
import { rowTitleOf } from './row-text.ts'
import { useExistingRecordPicking } from './use-existing-record-picking.tsx'
import styles from './record-sheet.module.css'

/** What {@link RecordSheet} shows and does. */
interface RecordSheetProps {
  /** The review the record is read off. */
  readonly review: Review
  /** The record the sheet is open for, as `review` resolves it. */
  readonly resolved: PlanResolution.ResolvedRecord
  /** Whether the write is in flight: no choice can be made until it settles. */
  readonly importInFlight: boolean
  readonly makeChoice: ImportActions['makeChoice']
  readonly pickExistingRecord: ImportActions['pickExistingRecord']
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
 * bottom: the record's title, with a Changed chip once the reviewer changed
 * its choice, over the file it is listed under; **On import**, its choice
 * (`OnImportChoice`); and its Details (`RecordSheetDetails`).
 *
 * @remarks
 * Each part under the title is a section of its own, in a file of its own.
 * The sheet holds the existing-record picker its choice opens
 * (`useExistingRecordPicking`, over this one record) and shows it after the
 * sheet's own dialog, so the picker opens over the sheet. When the picker
 * closes and what opened it is gone, focus goes to the record's title.
 */
const RecordSheet = ({
  review,
  resolved,
  importInFlight,
  makeChoice,
  pickExistingRecord,
  onClosed,
}: RecordSheetProps): JSX.Element => {
  const titleRef = useRef<HTMLHeadingElement>(null)
  const { entry, label, id } = resolved
  const { record } = entry
  const { readAt: now, plan } = review
  const { openPicker, picker } = useExistingRecordPicking(pickExistingRecord, titleRef, now, plan, [
    entry,
  ])
  const title = rowTitleOf(now, entry)
  const referrers = RecordReferences.referrersOf(plan.recordReferences, record.key).length
  const possibleMerges = possibleMergesOfRecord(review.possibleMerges, record.key)
  return (
    <>
      <Dialog open onClose={onClosed} title={IncomingRecord.resourceTypeOf(record)}>
        <div className={styles['record-sheet']}>
          <div className={styles['record-sheet__heading']}>
            <div className={styles['record-sheet__titles']}>
              <h3 ref={titleRef} tabIndex={-1} className={styles['record-sheet__title']}>
                {title}
              </h3>
              {PlanEntry.isChanged(entry) ? <Chip>{CHANGED_CHIP}</Chip> : null}
            </div>
            <span className={styles['record-sheet__file']}>{RecordText.fileTitleOf(record)}</span>
          </div>
          <RecordSheetSection heading={ON_IMPORT_HEADING}>
            <OnImportChoice
              now={now}
              entry={entry}
              title={title}
              referrers={referrers}
              possibleMerges={possibleMerges}
              suggestionReason={ReasonTag.suggestionReasonOf({
                entry,
                possibleMerges,
                suggestedDifferences: PlanSections.suggestedDifferencesOf(
                  review.possibleMerges,
                  entry
                ),
                label,
                referrers,
              })}
              importInFlight={importInFlight}
              makeChoice={makeChoice}
              openPicker={openPicker}
            />
          </RecordSheetSection>
          <RecordSheetDetails
            literalReference={Option.map(id, (idIfAdded) =>
              IncomingRecord.literalReferenceUnder(record, idIfAdded)
            )}
          />
        </div>
      </Dialog>
      {picker}
    </>
  )
}

export { RecordSheet }
export type { RecordSheetProps }
