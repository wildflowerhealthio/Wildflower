import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { useCopyToClipboard } from './use-copy-to-clipboard.ts'

afterEach(() => {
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
