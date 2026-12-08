/**
 * The record sheet's logic: what its sections show, read off the review,
 * and the handler that shows another record of the import in its place.
 *
 * @packageDocumentation
 */
import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import { type RefObject, useMemo } from 'react'
import { flushSync } from 'react-dom'

import * as RecordSheetSections from './record-sheet-sections.ts'
import { referencedRecordsOf } from './row-text.ts'

/** What {@link useRecordSheet} gives the sheet. */
interface RecordSheet {
  readonly sections: RecordSheetSections.Type
  /** Show the record under `key` in the sheet, in place of this one, and focus its title. */
  readonly handleShowRecord: (key: RecordKey.Type) => void
}

/**
 * The sheet's sections for `resolved` (`RecordSheetSections.of`), and the
 * handler a reference to another record of the import follows.
 *
 * @remarks
 * Every record is titled once per resolution (`referencedRecordsOf`), and
 * the sections are read again when the review or the record changes.
 *
 * Following a reference shows the other record in the same sheet
 * (`showRecord`). The row followed is gone once it is shown, so it is shown
 * at once and focus goes to its title (`title`), not left on nothing.
 *
 * @param title - The sheet's title, focusable from script (`tabIndex={-1}`)
 * @param showRecord - Show the record under a key in the sheet
 * @param review - The review the record is read off
 * @param resolved - The record the sheet is open for, as `review` resolves it
 */
const useRecordSheet = (
  title: RefObject<HTMLElement | null>,
  showRecord: (key: RecordKey.Type) => void,
  review: Review,
  resolved: PlanResolution.ResolvedRecord
): RecordSheet => {
  const { readAt, resolution } = review
  const referencedRecords = useMemo(
    () => referencedRecordsOf(readAt, resolution),
    [readAt, resolution]
  )
  const sections = useMemo(
    () => RecordSheetSections.of(review, referencedRecords, resolved),
    [review, referencedRecords, resolved]
  )
  const handleShowRecord = (key: RecordKey.Type): void => {
    flushSync(() => {
      showRecord(key)
    })
    title.current?.focus()
  }
  return { sections, handleShowRecord }
}

export { useRecordSheet }
