/**
 * The record sheet of the import plan page: which record it is open for,
 * the action that opens it, which it provides to the rows beneath it, and
 * the sheet itself, so neither the page nor a row holds any of them.
 *
 * @packageDocumentation
 */
import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Equal, Option } from 'effect'
import { type JSX, type ReactNode, type RefObject, useCallback, useRef, useState } from 'react'

import { OpenRecordActionContext } from '../open-record-action-context.ts'
import type { ReferencedRecords } from '../wording/row-text.ts'
import { RecordSheet } from './record-sheet.tsx'

/** What {@link RecordSheetHost} opens the sheet over, and for whom. */
interface RecordSheetHostProps {
  /** The review under way, whose plan's records the sheet opens for. */
  readonly review: Review
  /** Every record of the review's resolution, titled once (`useReferencedRecords`). */
  readonly referencedRecords: ReferencedRecords
  /** Whether the write is in flight. */
  readonly importInFlight: boolean
  /** Where focus goes when the sheet closes and the row that opened it is gone: a heading of the page, focusable from script (`tabIndex={-1}`). */
  readonly fallbackFocus: RefObject<HTMLElement | null>
  /** The rows that open the sheet, which read its action with `useOpenRecordAction`. */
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
 * review. This component renders it, not the record's row, so it stays
 * until its dialog closes though a choice made in it folds the row away or
 * sorts it off its group's shown page. The `Dialog` is modal, so where it
 * sits among `children`'s siblings does not show.
 *
 * When the dialog closes, the `Dialog` puts focus back on the row that
 * opened it. When that row is gone from the page, focus goes to
 * `fallbackFocus` instead of being left on nothing.
 *
 * A reference followed in the sheet shows the record it names in the same
 * sheet, so what opened the sheet stays the row focus goes back to.
 *
 * When the plan no longer holds the record the sheet is open for, because
 * a read again dropped it, the sheet is open for none from that render on,
 * so a later read that brings the record back does not open it.
 */
const RecordSheetHost = ({
  review,
  referencedRecords,
  importInFlight,
  fallbackFocus,
  children,
}: RecordSheetHostProps): JSX.Element => {
  const [openFor, setOpenFor] = useState<Option.Option<RecordKey.Type>>(Option.none())
  const opener = useRef<Element | null>(null)
  const openRecord = useCallback((key: RecordKey.Type): void => {
    opener.current = document.activeElement
    setOpenFor(Option.some(key))
  }, [])
  const showRecord = useCallback((key: RecordKey.Type): void => {
    setOpenFor(Option.some(key))
  }, [])
  const openForResolved = Option.flatMap(openFor, (key) =>
    Arr.findFirst(review.resolution, ({ entry }) => Equal.equals(entry.record.key, key))
  )
  if (Option.isSome(openFor) && Option.isNone(openForResolved)) setOpenFor(Option.none())
  return (
    <>
      <OpenRecordActionContext value={openRecord}>{children}</OpenRecordActionContext>
      {openForResolved.pipe(
        Option.map((resolved) => (
          <RecordSheet
            key="record-sheet"
            review={review}
            referencedRecords={referencedRecords}
            resolved={resolved}
            importInFlight={importInFlight}
            showRecord={showRecord}
            onClosed={() => {
              setOpenFor(Option.none())
              if (opener.current?.isConnected !== true) fallbackFocus.current?.focus()
              opener.current = null
            }}
          />
        )),
        Option.getOrNull
      )}
    </>
  )
}

export { RecordSheetHost }
