/**
 * A record dialog: which record of a list a dialog is open for, opened from
 * a control that focus goes back to when the dialog closes.
 *
 * @packageDocumentation
 */
import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, Equal, Option } from 'effect'
import { type RefObject, useCallback, useRef, useState } from 'react'

/** What {@link useRecordDialog} gives the list that shows the dialog. */
interface RecordDialog<Item> {
  /** The list's item the dialog is open for; `None` while it is closed. */
  readonly openFor: Option.Option<Item>
  /** Open the dialog for the record under `key`, from the element that has focus: the same function on every render. */
  readonly open: (key: RecordKey.Type) => void
  /** Show the record under `key` in the open dialog, in place of the one it shows: the same function on every render. */
  readonly show: (key: RecordKey.Type) => void
  /** The dialog has closed: it is open for none, and focus goes to `fallbackFocus` when what opened it is gone. */
  readonly close: () => void
}

/**
 * Which of `items` a dialog is open for, opened under a record's key.
 *
 * @remarks
 * The dialog is open for at most one record, one of the list's own. When
 * the dialog closes, the `Dialog` puts focus back on what opened it. When
 * that is gone from the page, focus goes to `fallbackFocus` instead of being
 * left on nothing.
 *
 * When `items` no longer holds the record the dialog is open for, because a
 * read again dropped it or moved it to another list, the dialog is open for
 * none from that render on, so a later read that brings the record back
 * does not open it.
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
  const [openForKey, setOpenForKey] = useState<Option.Option<RecordKey.Type>>(Option.none())
  const opener = useRef<Element | null>(null)
  const open = useCallback((key: RecordKey.Type): void => {
    opener.current = document.activeElement
    setOpenForKey(Option.some(key))
  }, [])
  const show = useCallback((key: RecordKey.Type): void => {
    setOpenForKey(Option.some(key))
  }, [])
  const openFor = Option.flatMap(openForKey, (key) =>
    Arr.findFirst(items, (item) => Equal.equals(keyOf(item), key))
  )
  if (Option.isSome(openForKey) && Option.isNone(openFor)) setOpenForKey(Option.none())
  const close = (): void => {
    setOpenForKey(Option.none())
    if (opener.current?.isConnected !== true) fallbackFocus.current?.focus()
    opener.current = null
  }
  return { openFor, open, show, close }
}

export { useRecordDialog }
