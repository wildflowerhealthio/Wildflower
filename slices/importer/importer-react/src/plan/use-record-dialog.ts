/**
 * A record dialog: which record of a list is a dialog's active record, opened
 * from a control that focus goes back to when the dialog closes.
 *
 * @packageDocumentation
 */
import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { useValueChangeEffect } from '@wildflowerhealthio/react-kitchen-sink'
import { Array as Arr, Equal, Option } from 'effect'
import { type RefObject, useCallback, useRef, useState } from 'react'

/** What {@link useRecordDialog} gives the list that shows the dialog. */
interface RecordDialog<Item> {
  /** The list's item for the dialog's active record; `None` while it is closed. */
  readonly activeRecord: Option.Option<Item>
  /** Open the dialog with the record under `key` active, from the element that has focus: the same function on every render. */
  readonly openRecord: (key: RecordKey.Type) => void
  /**
   * Make the record under `key` the open dialog's active record, in place of the one it shows, keeping
   * what opened the dialog: the same function on every render. On a closed dialog it opens it as `openRecord` does.
   */
  readonly switchActiveRecord: (key: RecordKey.Type) => void
  /** The dialog has closed: it has no active record, and focus goes to `fallbackFocus` when what opened it is gone. */
  readonly close: () => void
}

/**
 * Which of `items` is a dialog's active record, opened under a record's key.
 *
 * @remarks
 * The dialog has at most one active record, one of the list's own. When
 * the dialog closes, the `Dialog` puts focus back on what opened it. When
 * that is gone from the page, focus goes to `fallbackFocus` instead of being
 * left on nothing.
 *
 * When `items` no longer holds the active record, because a read again
 * dropped it or moved it to another list, the dialog closes from that render
 * on, so a later read that brings the record back does not open it, and
 * focus goes to `fallbackFocus`, since the dialog was unmounted, not closed.
 *
 * @param fallbackFocus - Where focus goes when what opened the dialog is gone: focusable from script (`tabIndex={-1}`)
 * @param keyOf - The key of an item's record
 * @param items - The list's items, shown or not
 */
const useRecordDialog = <Item>(
  fallbackFocus: RefObject<HTMLElement | null>,
  keyOf: (item: Item) => RecordKey.Type,
  items: readonly Item[]
): RecordDialog<Item> => {
  const [activeRecordKey, setActiveRecordKey] = useState<Option.Option<RecordKey.Type>>(
    Option.none()
  )
  const opener = useRef<Element | null>(null)
  const openRecord = useCallback((key: RecordKey.Type): void => {
    opener.current = document.activeElement
    setActiveRecordKey(Option.some(key))
  }, [])
  const switchActiveRecord = useCallback((key: RecordKey.Type): void => {
    opener.current ??= document.activeElement
    setActiveRecordKey(Option.some(key))
  }, [])
  const activeRecord = Option.flatMap(activeRecordKey, (key) =>
    Arr.findFirst(items, (item) => Equal.equals(keyOf(item), key))
  )
  const isActiveRecordDropped = Option.isSome(activeRecordKey) && Option.isNone(activeRecord)
  // A dropped record's dialog is unmounted, not closed, so neither `close`
  // nor the `Dialog` moves focus: once it is gone, forget the record and
  // focus the fallback.
  useValueChangeEffect(isActiveRecordDropped, () => {
    if (!isActiveRecordDropped) return
    setActiveRecordKey(Option.none())
    fallbackFocus.current?.focus()
    opener.current = null
  })
  const close = (): void => {
    setActiveRecordKey(Option.none())
    if (opener.current?.isConnected !== true) fallbackFocus.current?.focus()
    opener.current = null
  }
  return { activeRecord, openRecord, switchActiveRecord, close }
}

export { useRecordDialog }
