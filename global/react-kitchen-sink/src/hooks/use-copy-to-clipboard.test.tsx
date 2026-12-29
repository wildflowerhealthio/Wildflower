import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { useCopyToClipboard } from './use-copy-to-clipboard.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useCopyToClipboard', () => {
  it('should copy the text and say so, until the text changes', async () => {
    const writeText = vi.fn(async (_text: string): Promise<void> => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const { result, rerender } = renderHook(({ text }) => useCopyToClipboard(text), {
      initialProps: { text: 'first' },
    })
    const before = result.current.outcome

    await act(async () => result.current.copy())
    const copied = result.current.outcome
    rerender({ text: 'second' })

    expect({
      before,
      copied,
      changed: result.current.outcome,
      wrote: writeText.mock.calls,
    }).toEqual({ before: 'idle', copied: 'copied', changed: 'idle', wrote: [['first']] })
  })

  it('should say copied for as long as asked, counted again from each copy', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('navigator', { clipboard: { writeText: async (): Promise<void> => {} } })
    const { result } = renderHook(() => useCopyToClipboard('text', { copiedForMs: 1000 }))
    const standing = (): readonly [string, number] => [
      result.current.outcome,
      result.current.copies,
    ]
    const wait = (ms: number): void => {
      act(() => {
        vi.advanceTimersByTime(ms)
      })
    }

    await act(async () => result.current.copy())
    wait(900)
    await act(async () => result.current.copy())
    wait(900)
    const shortOfTheSecond = standing()
    wait(100)

    expect({ shortOfTheSecond, after: standing() }).toEqual({
      shortOfTheSecond: ['copied', 2],
      after: ['idle', 2],
    })
  })

  it.each([
    [
      'the clipboard refuses',
      { clipboard: { writeText: async (): Promise<void> => Promise.reject(new Error('denied')) } },
    ],
    ['the page has no clipboard', {}],
  ])('should say the copy was refused when %s', async (_case, navigator) => {
    vi.stubGlobal('navigator', navigator)
    const { result } = renderHook(() => useCopyToClipboard('text'))

    await act(async () => result.current.copy())

    expect(result.current.outcome).toBe('refused')
  })
})
