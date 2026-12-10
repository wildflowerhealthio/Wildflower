import { act, cleanup, render, screen } from '@testing-library/react'
import { type JSX, useState } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test'

import { useIsWhollyInView } from './use-is-wholly-in-view.ts'

/** One `IntersectionObserver` the hook built: its thresholds, and a way to report to it. */
interface FakeObserver {
  readonly threshold: number | readonly number[] | undefined
  disconnected: boolean
  /** Report how much of the element shows, as the browser would. */
  readonly report: (intersectionRatio: number) => void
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
        callback: (entries: readonly { readonly intersectionRatio: number }[]) => void,
        options?: IntersectionObserverInit
      ) {
        this.fake = {
          threshold: options?.threshold,
          disconnected: false,
          report: (intersectionRatio) => {
            callback([{ intersectionRatio }])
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

const Place = (): JSX.Element => {
  const [place, setPlace] = useState<HTMLDivElement | null>(null)
  const isInView = useIsWhollyInView(place)
  return <div ref={setPlace}>{isInView ? 'in view' : 'out of view'}</div>
}

/** Report to the latest observer, then read what the place says. */
const reportAndRead = (intersectionRatio: number): string | null => {
  act(() => {
    observers.at(-1)?.report(intersectionRatio)
  })
  return screen.getByText(/in view|out of view/).textContent
}

describe('useIsWhollyInView', () => {
  test('watches for the whole element in view', () => {
    render(<Place />)

    expect(observers.map(({ threshold }) => threshold)).toEqual([1])
  })

  test('is in view only while the whole element shows', () => {
    render(<Place />)

    expect([reportAndRead(1), reportAndRead(0.6), reportAndRead(0), reportAndRead(1)]).toEqual([
      'in view',
      'out of view',
      'out of view',
      'in view',
    ])
  })

  test('is in view where there is no IntersectionObserver', () => {
    vi.stubGlobal('IntersectionObserver', undefined)

    render(<Place />)

    expect(screen.getByText(/in view|out of view/).textContent).toBe('in view')
  })

  test('stops watching when the element unmounts', () => {
    const { unmount } = render(<Place />)

    unmount()

    expect(observers.map(({ disconnected }) => disconnected)).toEqual([true])
  })
})
