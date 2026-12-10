import { act, cleanup, render, screen } from '@testing-library/react'
import { type JSX, useState } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test'

import { useIsTopAboveViewport } from './use-is-top-above-viewport.ts'

/** One `IntersectionObserver` the hook built: its root margin, and a way to report to it. */
interface FakeObserver {
  readonly rootMargin: string | undefined
  disconnected: boolean
  /** Report the element's box with its top at `top`, as the browser would. */
  readonly report: (top: number) => void
}

let observers: FakeObserver[] = []

/** A box 80px tall whose top is at `top`, in client coordinates. */
const boxWithTop = (top: number): DOMRect => new DOMRect(0, top, 600, 80)

beforeEach(() => {
  observers = []
  // jsdom has no `IntersectionObserver`: this one records each observer
  // built and lets a test report an element's box to it.
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      private readonly fake: FakeObserver
      constructor(
        callback: (entries: readonly { readonly boundingClientRect: DOMRectReadOnly }[]) => void,
        options?: IntersectionObserverInit
      ) {
        this.fake = {
          rootMargin: options?.rootMargin,
          disconnected: false,
          report: (top) => {
            callback([{ boundingClientRect: boxWithTop(top) }])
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
  vi.restoreAllMocks()
})

const Card = (): JSX.Element => {
  const [card, setCard] = useState<HTMLDivElement | null>(null)
  const isAbove = useIsTopAboveViewport(card)
  return <div ref={setCard}>{isAbove ? 'above' : 'not above'}</div>
}

/** What the card says now. */
const said = (): string | null => screen.getByText(/above/).textContent

/** Report to the latest observer, then read what the card says. */
const reportAndRead = (top: number): string | null => {
  act(() => {
    observers.at(-1)?.report(top)
  })
  return said()
}

describe('useIsTopAboveViewport', () => {
  test('watches against a root that runs on below the viewport', () => {
    render(<Card />)

    expect(observers.map(({ rootMargin }) => rootMargin)).toEqual(['0px 0px 1000000% 0px'])
  })

  test("is above only while the element's top edge is past the viewport's", () => {
    render(<Card />)

    expect([
      reportAndRead(900),
      reportAndRead(40),
      reportAndRead(0),
      reportAndRead(-1),
      reportAndRead(-2400),
      reportAndRead(1600),
    ]).toEqual(['not above', 'not above', 'not above', 'above', 'above', 'not above'])
  })

  test('says so from its first frame when the page opens already scrolled past it', () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(boxWithTop(-300))

    render(<Card />)

    expect(said()).toBe('above')
  })

  test('is not above on its first frame when the element is still below the viewport', () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(boxWithTop(1600))

    render(<Card />)

    expect(said()).toBe('not above')
  })

  test('is not above where there is no IntersectionObserver', () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(boxWithTop(-300))

    render(<Card />)

    expect(said()).toBe('not above')
  })

  test('stops watching when the element unmounts', () => {
    const { unmount } = render(<Card />)

    unmount()

    expect(observers.map(({ disconnected }) => disconnected)).toEqual([true])
  })
})
