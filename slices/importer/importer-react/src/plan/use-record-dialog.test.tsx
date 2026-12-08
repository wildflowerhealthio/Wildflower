import { act, cleanup, renderHook, type RenderHookResult } from '@testing-library/react'
import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { Option } from 'effect'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import { incomingRecordOf, tyraWire } from './plan.test-helpers.ts'
import { useRecordDialog } from './use-record-dialog.ts'

/**
 * Covers a record dialog: which item it is open for, that it is open for
 * none once its record leaves the list and stays so when it comes back, and
 * where focus goes when it closes.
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
      useRecordDialog({ current: fallback }, ({ key }: Item) => key, list),
    { initialProps: { list: items } }
  )

describe('useRecordDialog', () => {
  it('is open for the item it is opened for, and shows another in its place', () => {
    const { result } = renderDialog(elementOnPage(false), [ada, bea])

    act(() => {
      result.current.open(ada.key)
    })
    const opened = result.current.openFor
    act(() => {
      result.current.show(bea.key)
    })

    expect({ opened, shown: result.current.openFor }).toEqual({
      opened: Option.some(ada),
      shown: Option.some(bea),
    })
  })

  it('is open for none once its record leaves the list, and stays so when it comes back', () => {
    const { result, rerender } = renderDialog(elementOnPage(false), [ada, bea])

    act(() => {
      result.current.open(ada.key)
    })
    rerender({ list: [bea] })
    rerender({ list: [ada, bea] })

    expect(result.current.openFor).toEqual(Option.none())
  })

  it('focuses the fallback on close once what opened it is gone, and leaves focus alone while it is there', () => {
    const fallback = elementOnPage(false)
    const { result } = renderDialog(fallback, [ada])

    const opener = elementOnPage(true)
    act(() => {
      result.current.open(ada.key)
    })
    opener.remove()
    act(() => {
      result.current.close()
    })
    const focusedOnceGone = document.activeElement

    const keptOpener = elementOnPage(true)
    act(() => {
      result.current.open(ada.key)
    })
    keptOpener.focus()
    act(() => {
      result.current.close()
    })

    expect({
      focusedOnceGone: focusedOnceGone === fallback,
      focusedWhileThere: document.activeElement === keptOpener,
      openFor: result.current.openFor,
    }).toEqual({ focusedOnceGone: true, focusedWhileThere: true, openFor: Option.none() })
  })
})
