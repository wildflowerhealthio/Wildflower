/**
 * The existing-record picker of a list of rows or cards: the list holds
 * which of its records the picker is open for and shows the picker itself,
 * so a row or card takes neither the picker nor the plan the picker reads.
 *
 * @packageDocumentation
 */
import {
  type BatchAsRead,
  type ImportPlan,
  RecordKeyed,
  type PlanEntry,
  type RecordKey,
} from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, type DateTime, Option } from 'effect'
import type { RefObject } from 'react'

import { useImportActions } from '../import-actions-context.ts'
import { useRecordDialog } from '../use-record-dialog.ts'
import * as RecordText from '../wording/record-text.ts'
import type { ExistingPickerProps } from './existing-picker.tsx'
import * as ExistingRecordQuery from './existing-record-query.ts'

/** What {@link useExistingRecordPicking} gives a list. */
interface ExistingRecordPicking {
  /** Open the picker for the record under `key`: the same function on every render. */
  readonly openExistingRecordPicker: (key: RecordKey.Type) => void
  /**
   * What the picker shows and does while it is open for one of the list's
   * records (`ExistingPicker`'s props); `None` while it is closed. The list
   * renders it once, after its rows or cards.
   */
  readonly existingRecordPicker: Option.Option<ExistingPickerProps>
}

/**
 * The existing-record picker of a list of rows or cards: which record it is
 * open for, a stable way to open it, and the picker's props while it is
 * open.
 *
 * @remarks
 * The picker is open for at most one record, one of the list's own
 * (`entries`). The list renders it, not the record's row or card, so it
 * stays until its dialog closes, by a pick or not, though the pick folds
 * the row away or sorts it off the shown page. Picking a record merges the
 * record into it (the import's `pickExistingRecord` for a server record,
 * `pickIncomingRecord` for another of the import, `useImportActions`).
 *
 * Its active record, and where focus goes when it closes, are a record
 * dialog's (`useRecordDialog`): when the link that opened it is gone,
 * because the pick folded its row away or sorted it off the shown page,
 * focus goes to the list's heading (`heading`). When the list no longer
 * holds the active record, the picker closes, which holds for a list that
 * shows nothing while it has no records, as long as it still calls this hook.
 *
 * @param heading - The list's heading, focusable from script (`tabIndex={-1}`)
 * @param now - The instant a person's name in use is judged at
 * @param batch - The batch as read, whose file set the picker names the record's file by
 * @param plan - The plan under review, which the picker shows a merge's differences in
 * @param entries - The entries of the list's own records, shown or not
 */
const useExistingRecordPicking = (
  heading: RefObject<HTMLElement | null>,
  now: DateTime.Zoned,
  batch: Pick<BatchAsRead, 'fileSets'>,
  plan: ImportPlan.Type,
  entries: readonly PlanEntry.Type[]
): ExistingRecordPicking => {
  const { pickExistingRecord, pickIncomingRecord } = useImportActions()
  const {
    activeRecord: pickingForEntry,
    openRecord: openExistingRecordPicker,
    close: closeExistingRecordPicker,
  } = useRecordDialog(heading, (key) =>
    Arr.findFirst(entries, (entry) => RecordKeyed.sameKey(entry, key))
  )
  const existingRecordPicker = pickingForEntry.pipe(
    Option.flatMap((entry) =>
      Option.map(
        ExistingRecordQuery.queriableResourceTypeOf(entry),
        (resourceType): ExistingPickerProps => ({
          now,
          plan,
          fileSets: batch.fileSets,
          entry,
          fileTitle: RecordText.fileTitleOf(batch, entry),
          resourceType,
          onPick: ({ into, knownBy }) =>
            knownBy._tag === 'SavedAsNewByThisImport'
              ? pickIncomingRecord(RecordKeyed.keyOf(entry), RecordKeyed.keyOf(knownBy.savedAsNew))
              : pickExistingRecord(RecordKeyed.keyOf(entry), into),
          onClosed: closeExistingRecordPicker,
        })
      )
    )
  )
  return { openExistingRecordPicker, existingRecordPicker }
}

export { useExistingRecordPicking }
