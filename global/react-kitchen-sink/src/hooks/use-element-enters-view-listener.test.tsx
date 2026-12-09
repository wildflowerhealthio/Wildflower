import { cleanup, render } from '@testing-library/react'
import { type JSX, useState } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test'

import { useElementEntersViewListener } from './use-element-enters-view-listener.ts'

/** One `IntersectionObserver` the hook built: what it observes, and whether it is disconnected. */
interface FakeObserver {
  readonly observed: Element[]
  disconnected: boolean
  /** Report `isIntersecting` for the observed element, as the browser would. */
  readonly report: (isIntersecting: boolean) => void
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
      constructor(callback: (entries: readonly { readonly isIntersecting: boolean }[]) => void) {
        this.fake = {
          observed: [],
          disconnected: false,
          report: (isIntersecting) => {
            callback([{ isIntersecting }])
          },
        }
        observers.push(this.fake)
      }
      observe(element: Element): void {
        this.fake.observed.push(element)
      }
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

const ListEnd = ({
  onEnterView,
  isShown = true,
  listEndKey = 'list-end',
}: {
  readonly onEnterView: () => void
  readonly isShown?: boolean
  readonly listEndKey?: string
}): JSX.Element => {
  const [listEndIntersectionTarget, setListEndIntersectionTarget] = useState<HTMLDivElement | null>(
    null
  )
  useElementEntersViewListener(listEndIntersectionTarget, onEnterView)
  return (
    <>
      {isShown ? (
        <div key={listEndKey} ref={setListEndIntersectionTarget} data-testid="list-end" />
      ) : null}
    </>
  )
}

describe('useElementEntersViewListener', () => {
  test('observes the element and calls back when it enters the view', () => {
    // Arrange
    const onEnterView = vi.fn()
    const { getByTestId } = render(<ListEnd onEnterView={onEnterView} />)

    // Act
    observers[0]?.report(true)

    // Assert
    expect(observers.map(({ observed }) => observed)).toEqual([[getByTestId('list-end')]])
    expect(onEnterView).toHaveBeenCalledTimes(1)
  })

  test('does not call back for an entry that is not intersecting', () => {
    // Arrange
    const onEnterView = vi.fn()
    render(<ListEnd onEnterView={onEnterView} />)

    // Act
    observers[0]?.report(false)

    // Assert
    expect(observers).toHaveLength(1)
    expect(onEnterView).not.toHaveBeenCalled()
  })

  test('builds a new observer for a new callback, disconnecting the last one', () => {
    // Arrange
    const first = vi.fn()
    const second = vi.fn()
    const { rerender } = render(<ListEnd onEnterView={first} />)

    // Act
    rerender(<ListEnd onEnterView={second} />)
    observers[1]?.report(true)

    // Assert
    expect(observers.map(({ disconnected }) => disconnected)).toEqual([true, false])
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })

  test('disconnects on unmount', () => {
    // Arrange
    const { unmount } = render(<ListEnd onEnterView={vi.fn()} />)

    // Act
    unmount()

    // Assert
    expect(observers.map(({ disconnected }) => disconnected)).toEqual([true])
  })

  test('observes an element that mounts after the first render', () => {
    // Arrange
    const onEnterView = vi.fn()
    const { rerender, getByTestId } = render(<ListEnd onEnterView={onEnterView} isShown={false} />)

    // Act
    rerender(<ListEnd onEnterView={onEnterView} isShown />)
    observers.at(-1)?.report(true)

    // Assert
    expect(observers.map(({ observed }) => observed)).toEqual([[getByTestId('list-end')]])
    expect(onEnterView).toHaveBeenCalledTimes(1)
  })

  test('disconnects when the element unmounts', () => {
    // Arrange
    const onEnterView = vi.fn()
    const { rerender } = render(<ListEnd onEnterView={onEnterView} />)

    // Act
    rerender(<ListEnd onEnterView={onEnterView} isShown={false} />)

    // Assert
    expect(observers.map(({ disconnected }) => disconnected)).toEqual([true])
  })

  test('moves to an element that replaces the one observed', () => {
    // Arrange
    const onEnterView = vi.fn()
    const { rerender, getByTestId } = render(<ListEnd onEnterView={onEnterView} />)

    // Act
    rerender(<ListEnd onEnterView={onEnterView} listEndKey="replacement" />)

    // Assert
    expect(observers.map(({ disconnected }) => disconnected)).toEqual([true, false])
    expect(observers.at(-1)?.observed).toEqual([getByTestId('list-end')])
  })
})
