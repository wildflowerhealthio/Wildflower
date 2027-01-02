import { act, cleanup, render, screen } from '@testing-library/react'
import { Option } from 'effect'
import { type JSX, useState } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test'

import { useElementSize } from './use-element-size.ts'

/** One `ResizeObserver` the hook built, and a way to report to it. */
interface FakeObserver {
  disconnected: boolean
  /** Report the element's border box, as the browser would. */
  readonly report: (width: number, height: number) => void
}

let observers: FakeObserver[] = []

beforeEach(() => {
  observers = []
  // jsdom has no `ResizeObserver`: this one records each observer built and
  // lets a test report a size to it.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly fake: FakeObserver
      constructor(
        callback: (
          entries: readonly {
            readonly borderBoxSize: readonly {
              readonly inlineSize: number
              readonly blockSize: number
            }[]
          }[]
        ) => void
      ) {
        this.fake = {
          disconnected: false,
          report: (inlineSize, blockSize) => {
            callback([{ borderBoxSize: [{ inlineSize, blockSize }] }])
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

/** Shows the measured size of a box that can be taken off the page. */
const Measured = (): JSX.Element => {
  const [isBoxShown, setIsBoxShown] = useState(true)
  const [box, setBox] = useState<HTMLDivElement | null>(null)
  const boxSize = useElementSize(box)
  return (
    <>
      {isBoxShown ? <div ref={setBox} /> : null}
      <output>
        {Option.match(boxSize, {
          onNone: () => 'none',
          onSome: ({ width, height }) => `${width}x${height}`,
        })}
      </output>
      <button
        type="button"
        onClick={() => {
          setIsBoxShown(false)
        }}
      >
        Remove
      </button>
    </>
  )
}

const shownSize = (): string | null => screen.getByRole('status').textContent

describe('useElementSize', () => {
  test('has no size until the observer reports, then each size it reports', () => {
    render(<Measured />)
    const beforeAnyReport = shownSize()

    act(() => {
      observers[0]?.report(600, 90)
    })
    const first = shownSize()
    act(() => {
      observers[0]?.report(320, 120)
    })

    expect([beforeAnyReport, first, shownSize()]).toEqual(['none', '600x90', '320x120'])
  })

  test('has no size, and stops observing, once the element is gone', () => {
    render(<Measured />)
    act(() => {
      observers[0]?.report(600, 90)
    })

    act(() => {
      screen.getByRole('button', { name: 'Remove' }).click()
    })

    expect({ size: shownSize(), disconnected: observers[0]?.disconnected }).toEqual({
      size: 'none',
      disconnected: true,
    })
  })
})
