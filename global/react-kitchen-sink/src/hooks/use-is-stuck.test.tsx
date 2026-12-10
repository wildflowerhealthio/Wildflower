import { act, cleanup, render, screen } from '@testing-library/react'
import { type JSX, useState } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test'

import { useIsStuck } from './use-is-stuck.ts'

/** What the browser reports to an observer: how much of the element shows, and where its top is. */
interface Report {
  readonly intersectionRatio: number
  readonly top: number
}

/** One `IntersectionObserver` the hook built: its root margin, and a way to report to it. */
interface FakeObserver {
  readonly rootMargin: string | undefined
  disconnected: boolean
  readonly report: (report: Report) => void
}

let observers: FakeObserver[] = []

beforeEach(() => {
  observers = []
  // jsdom has no `IntersectionObserver`: this one records each observer
  // built and lets a test report an intersection to it.
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      private readonly fake: FakeObserver
      constructor(
        callback: (
          entries: readonly {
            readonly intersectionRatio: number
            readonly boundingClientRect: { readonly top: number }
          }[]
        ) => void,
        options?: IntersectionObserverInit
      ) {
        this.fake = {
          rootMargin: options?.rootMargin,
          disconnected: false,
          report: ({ intersectionRatio, top }) => {
            callback([{ intersectionRatio, boundingClientRect: { top } }])
          },
        }
        observers.push(this.fake)
      }
      observe(): void {}
      disconnect(): void {
        this.fake.disconnected = true
      }
    }
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const Bar = ({ position = 'sticky' }: { readonly position?: 'sticky' | 'static' }): JSX.Element => {
  const [bar, setBar] = useState<HTMLDivElement | null>(null)
  const isStuck = useIsStuck(bar)
  return (
    <div ref={setBar} style={{ position, top: '20px' }}>
      {isStuck ? 'stuck' : 'in place'}
    </div>
  )
}

/** Report to the latest observer, then read what the bar says. */
const reportAndRead = (report: Report): string | null => {
  act(() => {
    observers.at(-1)?.report(report)
  })
  return screen.getByText(/stuck|in place/).textContent
}

describe('useIsStuck', () => {
  test('watches from one pixel below the sticky top to far below the window', () => {
    render(<Bar />)

    expect(observers.map(({ rootMargin }) => rootMargin)).toEqual(['-21px 0px 1000000px 0px'])
  })

  test('is stuck only while the element is cut off at its sticky top', () => {
    render(<Bar />)

    expect([
      reportAndRead({ intersectionRatio: 1, top: 300 }),
      reportAndRead({ intersectionRatio: 0.97, top: 20 }),
      reportAndRead({ intersectionRatio: 0.5, top: 800 }),
    ]).toEqual(['in place', 'stuck', 'in place'])
  })

  test('is never stuck while the element is not sticky', () => {
    render(<Bar position="static" />)

    expect(reportAndRead({ intersectionRatio: 0.97, top: 20 })).toBe('in place')
  })

  test('is not stuck where there is no IntersectionObserver', () => {
    vi.stubGlobal('IntersectionObserver', undefined)

    render(<Bar />)

    expect(screen.getByText(/stuck|in place/).textContent).toBe('in place')
  })

  test('stops watching when the element unmounts', () => {
    const { unmount } = render(<Bar />)

    unmount()

    expect(observers.map(({ disconnected }) => disconnected)).toEqual([true])
  })
})
