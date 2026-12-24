import { act, cleanup, renderHook, type RenderHookResult } from '@testing-library/react'
import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, Equal, Option } from 'effect'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import { incomingRecordOf, tyraWire } from './plan.test-helpers.ts'
import { useRecordDialog } from './use-record-dialog.ts'

/**
 * Covers a record dialog: which item is its active record, that it closes
 * once that record leaves the list and stays closed when it comes back, and
 * where focus goes when it closes, also after a switch.
 */

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
})

/** An item of the list: a record's key, and its name. */
interface Item {
  readonly key: RecordKey.Type
  readonly name: string
}

const ada: Item = { key: incomingRecordOf(tyraWire(), 'Ada').key, name: 'Ada' }
const bea: Item = { key: incomingRecordOf(tyraWire(), 'Bea').key, name: 'Bea' }

/** A focusable element on the page, focused when `focused`. */
const elementOnPage = (focused: boolean): HTMLButtonElement => {
  const element = document.createElement('button')
  document.body.append(element)
  if (focused) element.focus()
  return element
}

/** The dialog over `items`, focus falling back to `fallback`. */
const renderDialog = (
  fallback: HTMLElement,
  items: readonly Item[]
): RenderHookResult<ReturnType<typeof useRecordDialog<Item>>, { readonly list: readonly Item[] }> =>
  renderHook(
    ({ list }: { readonly list: readonly Item[] }) =>
      useRecordDialog({ current: fallback }, (key) =>
        Arr.findFirst(list, (item) => Equal.equals(item.key, key))
      ),
    { initialProps: { list: items } }
  )

describe('useRecordDialog', () => {
  it('has the record it is opened with active, and switches to another in its place', () => {
    const { result } = renderDialog(elementOnPage(false), [ada, bea])

    act(() => {
      result.current.openRecord(ada.key)
    })
    const opened = result.current.activeRecord
    act(() => {
      result.current.switchActiveRecord(bea.key)
    })

    expect({ opened, shown: result.current.activeRecord }).toEqual({
      opened: Option.some(ada),
      shown: Option.some(bea),
    })
  })

  it('closes once its active record leaves the list, and stays closed when it comes back', () => {
    const { result, rerender } = renderDialog(elementOnPage(false), [ada, bea])

    act(() => {
      result.current.openRecord(ada.key)
    })
    rerender({ list: [bea] })
    rerender({ list: [ada, bea] })

    expect(result.current.activeRecord).toEqual(Option.none())
  })

  it('focuses the fallback on close once what opened it is gone, and leaves focus alone while it is there', () => {
    const fallback = elementOnPage(false)
    const { result } = renderDialog(fallback, [ada])

    const opener = elementOnPage(true)
    act(() => {
      result.current.openRecord(ada.key)
    })
    opener.remove()
    act(() => {
      result.current.close()
    })
    const focusedOnceGone = document.activeElement

    const keptOpener = elementOnPage(true)
    act(() => {
      result.current.openRecord(ada.key)
    })
    keptOpener.focus()
    act(() => {
      result.current.close()
    })

    expect({
      focusedOnceGone: focusedOnceGone === fallback,
      focusedWhileThere: document.activeElement === keptOpener,
      activeRecord: result.current.activeRecord,
    }).toEqual({ focusedOnceGone: true, focusedWhileThere: true, activeRecord: Option.none() })
  })

  it('keeps what opened it through a switch, and remembers what has focus when a switch opens it', () => {
    const fallback = elementOnPage(false)
    const { result } = renderDialog(fallback, [ada, bea])

    const opener = elementOnPage(true)
    act(() => {
      result.current.openRecord(ada.key)
    })
    const followedInDialog = elementOnPage(true)
    act(() => {
      result.current.switchActiveRecord(bea.key)
    })
    opener.remove()
    act(() => {
      result.current.close()
    })
    const focusedOnceOpenerGone = document.activeElement

    const switchedFrom = elementOnPage(true)
    act(() => {
      result.current.switchActiveRecord(ada.key)
    })
    switchedFrom.focus()
    act(() => {
      result.current.close()
    })

    expect({
      focusedOnceOpenerGone: focusedOnceOpenerGone === fallback,
      followedLinkStillThere: followedInDialog.isConnected,
      focusedWhileSwitchedFromThere: document.activeElement === switchedFrom,
    }).toEqual({
      focusedOnceOpenerGone: true,
      followedLinkStillThere: true,
      focusedWhileSwitchedFromThere: true,
    })
  })
})
