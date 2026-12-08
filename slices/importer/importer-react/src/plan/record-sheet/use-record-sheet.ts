/**
 * The record sheet's logic: its title, every record of the resolution
 * titled once and the records that reference this one (`useReferrers`),
 * which its sections read, the existing-record picker its choice opens, the
 * literal its Details show, and the handler that shows another record of
 * the import in its place. Each section reads what it shows in a hook of
 * its own.
 *
 * @packageDocumentation
 */
import { IncomingRecord, type RecordKey } from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import { type RefObject, useMemo, useRef } from 'react'
import { flushSync } from 'react-dom'

import type { ExistingPickerProps } from '../existing-picker/existing-picker.tsx'
import { useExistingRecordPicking } from '../existing-picker/use-existing-record-picking.ts'
import { type ReferencedRecords, referencedRecordsOf, rowTitleOf } from '../wording/row-text.ts'
import { type Referrer, useReferrers } from './use-referrers.ts'

/** What {@link useRecordSheet} gives the sheet. */
interface RecordSheet {
  /** Every record of the review's resolution, titled once (`referencedRecordsOf`). */
  readonly referencedRecords: ReferencedRecords
  /** The records that reference this one, with the fields they do so in (`useReferrers`). */
  readonly referrers: readonly Referrer[]
  /** The sheet's title element, focusable from script (`tabIndex={-1}`). */
  readonly titleRef: RefObject<HTMLHeadingElement | null>
  /** The record's title (`rowTitleOf`), which its heading and sections name it by. */
  readonly title: string
  /** The literal the record is written under or links to, which its Details show; `None` when it is not added. */
  readonly literalReference: Option.Option<string>
  /** Open the existing-record picker for the record under `key` (`useExistingRecordPicking`). */
  readonly openPicker: (key: RecordKey.Type) => void
  /** What the picker shows and does while it is open; `None` while it is closed. */
  readonly picking: Option.Option<ExistingPickerProps>
  /** Show the record under `key` in the sheet, in place of this one, and focus its title. */
  readonly handleShowRecord: (key: RecordKey.Type) => void
}

/**
 * The record sheet's logic for `resolved`'s record.
 *
 * @remarks
 * Following a reference shows the other record in the same sheet
 * (`showRecord`). The row followed is gone once it is shown, so it is shown
 * at once and focus goes to its title (`titleRef`), not left on nothing.
 *
 * The picker is over this one record (`useExistingRecordPicking`). When it
 * closes and what opened it is gone, focus goes to the title too.
 *
 * @param showRecord - Show the record under a key in the sheet
 * @param review - The review the record is read off
 * @param resolved - The record the sheet is open for, as `review` resolves it
 */
const useRecordSheet = (
  showRecord: (key: RecordKey.Type) => void,
  review: Review,
  resolved: PlanResolution.ResolvedRecord
): RecordSheet => {
  const titleRef = useRef<HTMLHeadingElement>(null)
  const { entry, id } = resolved
  const { readAt, plan, resolution } = review
  const { openPicker, picking } = useExistingRecordPicking(titleRef, readAt, plan, [entry])
  const referencedRecords = useMemo(
    () => referencedRecordsOf(readAt, resolution),
    [readAt, resolution]
  )
  const referrers = useReferrers(review, referencedRecords, resolved)
  const handleShowRecord = (key: RecordKey.Type): void => {
    flushSync(() => {
      showRecord(key)
    })
    titleRef.current?.focus()
  }
  return {
    referencedRecords,
    referrers,
    titleRef,
    title: rowTitleOf(readAt, entry),
    literalReference: Option.map(id, (idIfAdded) =>
      IncomingRecord.literalReferenceUnder(entry.record, idIfAdded)
    ),
    openPicker,
    picking,
    handleShowRecord,
  }
}

export { useRecordSheet }
