import { cleanup, render, screen } from '@testing-library/react'
import { type JSX, type RefObject, useRef } from 'react'
import { afterEach, describe, expect, test } from 'vite-plus/test'

import { useFallbackFocusOnUnmount } from './use-fallback-focus-on-unmount.ts'

afterEach(cleanup)

/** A row with a button inside, handing focus to `fallbackFocus` as it unmounts holding it. */
const Row = ({
  fallbackFocus,
}: {
  readonly fallbackFocus: RefObject<HTMLElement | null>
}): JSX.Element => {
  const rowRef = useRef<HTMLDivElement>(null)
  useFallbackFocusOnUnmount({ element: rowRef, fallbackFocus })
  return (
    <div ref={rowRef}>
      <button type="button">Row choice</button>
    </div>
  )
}

/** A heading that stays, beside the row while `showsRow`, and a button outside both. */
const Group = ({ showsRow }: { readonly showsRow: boolean }): JSX.Element => {
  const headingRef = useRef<HTMLHeadingElement>(null)
  return (
    <>
      <h2 ref={headingRef} tabIndex={-1}>
        Group
      </h2>
      {showsRow ? <Row fallbackFocus={headingRef} /> : null}
      <button type="button">Elsewhere</button>
    </>
  )
}

describe('useFallbackFocusOnUnmount', () => {
  test('moves focus to the fallback when the element unmounts holding it', () => {
    // Arrange
    const { rerender } = render(<Group showsRow />)
    screen.getByRole('button', { name: 'Row choice' }).focus()

    // Act
    rerender(<Group showsRow={false} />)

    // Assert
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Group' }))
  })

  test('leaves focus where it is when the element unmounts without it', () => {
    // Arrange
    const { rerender } = render(<Group showsRow />)
    screen.getByRole('button', { name: 'Elsewhere' }).focus()

    // Act
    rerender(<Group showsRow={false} />)

    // Assert
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Elsewhere' }))
  })
})
