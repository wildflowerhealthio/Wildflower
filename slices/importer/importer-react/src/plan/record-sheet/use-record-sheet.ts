/**
 * The record sheet's logic: what its sections show, read off the review,
 * the existing-record picker its choice opens, and the handler that shows
 * another record of the import in its place.
 *
 * @packageDocumentation
 */
import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import type { Option } from 'effect'
import { type RefObject, useMemo } from 'react'
import { flushSync } from 'react-dom'

import type { ExistingPickerProps } from '../existing-picker.tsx'
import { useExistingRecordPicking } from '../use-existing-record-picking.ts'
import { referencedRecordsOf } from '../wording/row-text.ts'
import * as RecordSheetSections from './record-sheet-sections.ts'

/** What {@link useRecordSheet} gives the sheet. */
interface RecordSheet {
  readonly sections: RecordSheetSections.Type
  /** Open the existing-record picker for the record under `key` (`useExistingRecordPicking`). */
  readonly openPicker: (key: RecordKey.Type) => void
  /** What the picker shows and does while it is open; `None` while it is closed. */
  readonly picking: Option.Option<ExistingPickerProps>
  /** Show the record under `key` in the sheet, in place of this one, and focus its title. */
  readonly handleShowRecord: (key: RecordKey.Type) => void
}

/**
 * The sheet's sections for `resolved` (`RecordSheetSections.of`), its
 * existing-record picker, and the handler a reference to another record of
 * the import follows.
 *
 * @remarks
 * Every record is titled once per resolution (`referencedRecordsOf`), and
 * the sections are read again when the review or the record changes.
 *
 * Following a reference shows the other record in the same sheet
 * (`showRecord`). The row followed is gone once it is shown, so it is shown
 * at once and focus goes to its title (`title`), not left on nothing.
 *
 * The picker is over this one record (`useExistingRecordPicking`). When it
 * closes and what opened it is gone, focus goes to the title too.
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
  const { openPicker, picking } = useExistingRecordPicking(title, readAt, review.plan, [
    resolved.entry,
  ])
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
  return { sections, openPicker, picking, handleShowRecord }
}

export { useRecordSheet }
