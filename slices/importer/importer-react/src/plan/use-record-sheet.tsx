/**
 * The record sheet of the import plan page: the page holds which record
 * the sheet is open for and shows the sheet itself, so a row takes neither
 * the sheet nor the review the sheet reads.
 *
 * @packageDocumentation
 */
import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Equal, Option } from 'effect'
import { type ReactNode, type RefObject, useCallback, useRef, useState } from 'react'

import type { ImportActions } from '../use-import-machine.ts'
import { RecordSheet } from './record-sheet.tsx'

/** What {@link useRecordSheet} gives the page. */
interface RecordSheetOpening {
  /** Open the sheet for the record under `key`: the same function on every render. */
  readonly openRecord: (key: RecordKey.Type) => void
  /** The sheet while it is open for a record of the plan, else `null`. The page renders it once, after its sections. */
  readonly sheet: ReactNode
}

/**
 * The record sheet of the import plan page: which record it is open for, a
 * stable way to open it, and the sheet itself.
 *
 * @remarks
 * The sheet is open for at most one record, any record of the plan under
 * review. The page renders it, not the record's row, so it stays until its
 * dialog closes though a choice made in it folds the row away or sorts it
 * off its group's shown page.
 *
 * When the dialog closes, the `Dialog` puts focus back on the row that
 * opened it. When that row is gone from the page, focus goes to `heading`
 * instead of being left on nothing.
 *
 * When the plan no longer holds the record the sheet is open for, because
 * a read again dropped it, the sheet is open for none from that render on,
 * so a later read that brings the record back does not open it.
 *
 * @param makeChoice - The import's action
 * @param pickExistingRecord - The import's action
 * @param heading - A heading of the page, focusable from script (`tabIndex={-1}`)
 * @param importInFlight - Whether the write is in flight
 * @param review - The review under way, whose plan's records the sheet opens for
 */
const useRecordSheet = (
  makeChoice: ImportActions['makeChoice'],
  pickExistingRecord: ImportActions['pickExistingRecord'],
  heading: RefObject<HTMLElement | null>,
  importInFlight: boolean,
  review: Review
): RecordSheetOpening => {
  const [openFor, setOpenFor] = useState<Option.Option<RecordKey.Type>>(Option.none())
  const opener = useRef<Element | null>(null)
  const openRecord = useCallback((key: RecordKey.Type): void => {
    opener.current = document.activeElement
    setOpenFor(Option.some(key))
  }, [])
  const openForResolved = Option.flatMap(openFor, (key) =>
    Arr.findFirst(review.resolution, ({ entry }) => Equal.equals(entry.record.key, key))
  )
  if (Option.isSome(openFor) && Option.isNone(openForResolved)) setOpenFor(Option.none())
  const sheet = openForResolved.pipe(
    Option.map((resolved) => (
      <RecordSheet
        key="record-sheet"
        review={review}
        resolved={resolved}
        importInFlight={importInFlight}
        makeChoice={makeChoice}
        pickExistingRecord={pickExistingRecord}
        onClosed={() => {
          setOpenFor(Option.none())
          if (opener.current?.isConnected !== true) heading.current?.focus()
          opener.current = null
        }}
      />
    )),
    Option.getOrNull
  )
  return { openRecord, sheet }
}

export { useRecordSheet }
