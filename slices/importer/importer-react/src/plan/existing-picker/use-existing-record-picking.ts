/**
 * The existing-record picker of a list of rows or cards: the list holds
 * which of its records the picker is open for and shows the picker itself,
 * so a row or card takes neither the picker nor the plan the picker reads.
 *
 * @packageDocumentation
 */
import type { ImportPlan, PlanEntry, RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, type DateTime, Equal, Option } from 'effect'
import { type RefObject, useCallback, useRef, useState } from 'react'

import { useImportActions } from '../import-actions-context.ts'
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
 * record into it (the import's `pickExistingRecord`, `useImportActions`).
 *
 * When the dialog closes, the `Dialog` puts focus back on the link that
 * opened it. When that link is gone from the page, because the pick folded
 * its row away or sorted it off the shown page, focus goes to the list's
 * heading (`heading`) instead of being left on nothing.
 *
 * When the list no longer holds the record the picker is open for, because
 * a read again dropped it or moved it to another list, the picker is open
 * for none from that render on, so a later read that brings the record back
 * does not open it. This holds for a list that shows nothing while it has
 * no records, as long as it still calls this hook.
 *
 * @param heading - The list's heading, focusable from script (`tabIndex={-1}`)
 * @param now - The instant a person's name in use is judged at
 * @param plan - The plan under review, which the picker shows a merge's differences in
 * @param entries - The entries of the list's own records, shown or not
 */
const useExistingRecordPicking = (
  heading: RefObject<HTMLElement | null>,
  now: DateTime.DateTime,
  plan: ImportPlan.Type,
  entries: readonly PlanEntry.Type[]
): ExistingRecordPicking => {
  const { pickExistingRecord } = useImportActions()
  const [pickingFor, setPickingFor] = useState<Option.Option<RecordKey.Type>>(Option.none())
  const opener = useRef<Element | null>(null)
  const openExistingRecordPicker = useCallback((key: RecordKey.Type): void => {
    opener.current = document.activeElement
    setPickingFor(Option.some(key))
  }, [])
  const pickingForEntry = Option.flatMap(pickingFor, (key) =>
    Arr.findFirst(entries, (entry) => Equal.equals(entry.record.key, key))
  )
  if (Option.isSome(pickingFor) && Option.isNone(pickingForEntry)) setPickingFor(Option.none())
  const existingRecordPicker = pickingForEntry.pipe(
    Option.flatMap((entry) =>
      Option.map(
        ExistingRecordQuery.queriableResourceTypeOf(entry.record),
        (resourceType): ExistingPickerProps => ({
          now,
          plan,
          entry,
          resourceType,
          onPick: (existing) => {
            pickExistingRecord(entry.record.key, existing)
          },
          onClosed: () => {
            setPickingFor(Option.none())
            if (opener.current?.isConnected !== true) heading.current?.focus()
            opener.current = null
          },
        })
      )
    )
  )
  return { openExistingRecordPicker, existingRecordPicker }
}

export { useExistingRecordPicking }
