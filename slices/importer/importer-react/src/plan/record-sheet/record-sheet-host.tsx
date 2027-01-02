/**
 * The record sheet of the import plan page: which record it is open for,
 * the action that opens it, which it provides to the rows and cards beneath it, and
 * the sheet itself, so neither the page nor a row holds any of them.
 *
 * @packageDocumentation
 */
import { OnePerRecord } from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import type { JSX, ReactNode, RefObject } from 'react'

import { OpenRecordActionContext } from '../open-record-action-context.ts'
import { useRecordDialog } from '../use-record-dialog.ts'
import type { ReferencedRecords } from '../wording/row-text.ts'
import { RecordSheet } from './record-sheet.tsx'

/** What {@link RecordSheetHost} opens the sheet over, and for whom. */
interface RecordSheetHostProps {
  /** The review under way, whose plan's records the sheet opens for. */
  readonly review: Review
  /** Every record of the review's resolution, titled once (`useReferencedRecords`). */
  readonly referencedRecords: ReferencedRecords
  /** Whether the files are read again under changed settings: no edit can be started until that settles. */
  readonly isReadingAgain: boolean
  /** Where focus goes when the sheet closes and the row or card that opened it is gone: a heading of the page, focusable from script (`tabIndex={-1}`). */
  readonly fallbackFocus: RefObject<HTMLElement | null>
  /** What holds the rows and cards that open the sheet, which read its action with `useOpenRecordAction`. */
  readonly children: ReactNode
}

/**
 * Provides the action that opens the sheet of the record under a key to
 * `children` (`OpenRecordActionContext`), and shows that sheet after them
 * while it is open.
 *
 * @remarks
 * The action is the same function on every render, and opening or closing
 * the sheet renders this component, not the page, so `children` is not
 * rendered again by either.
 *
 * The sheet is open for at most one record, any record of the plan under
 * review. This component renders it, not the record's row or card, so it stays
 * until its dialog closes though a choice made in it folds the row away or
 * sorts it off its group's shown page. The `Dialog` is modal, so where it
 * sits among `children`'s siblings does not show.
 *
 * Its active record, and where focus goes when it closes, are a record
 * dialog's (`useRecordDialog`): when the row or card that opened it is gone, focus
 * goes to `fallbackFocus`; when the plan no longer holds the active record,
 * a read again having dropped it, the sheet closes and focus goes to
 * `fallbackFocus` too.
 *
 * A reference followed in the sheet makes the record it names the sheet's
 * active record (`switchActiveRecordInSheet`), so what opened the sheet
 * stays what focus goes back to.
 */
const RecordSheetHost = ({
  review,
  referencedRecords,
  isReadingAgain,
  fallbackFocus,
  children,
}: RecordSheetHostProps): JSX.Element => {
  const {
    activeRecord: recordSheetResolved,
    openRecord: openRecordSheet,
    switchActiveRecord: switchActiveRecordInSheet,
    close: closeRecordSheet,
  } = useRecordDialog(fallbackFocus, (key) => OnePerRecord.get(review.resolution, key))
  return (
    <>
      <OpenRecordActionContext value={openRecordSheet}>{children}</OpenRecordActionContext>
      {recordSheetResolved.pipe(
        Option.map((resolved) => (
          <RecordSheet
            key="record-sheet"
            review={review}
            referencedRecords={referencedRecords}
            resolved={resolved}
            isReadingAgain={isReadingAgain}
            switchActiveRecord={switchActiveRecordInSheet}
            onClosed={closeRecordSheet}
          />
        )),
        Option.getOrNull
      )}
    </>
  )
}

export { RecordSheetHost }
