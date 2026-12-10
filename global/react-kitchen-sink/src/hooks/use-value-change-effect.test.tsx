import { cleanup, render } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

import { useValueChangeEffect } from './use-value-change-effect.ts'

afterEach(cleanup)

/** Calls `onChange` with the value it was rendered with, after each change of it. */
const Watcher = ({
  value,
  onChange,
}: {
  readonly value: string
  readonly onChange: (value: string) => void
}): null => {
  useValueChangeEffect(value, () => {
    onChange(value)
  })
  return null
}

describe('useValueChangeEffect', () => {
  test('calls nothing on mount, even under StrictMode', () => {
    // Arrange
    const onChange = vi.fn()

    // Act
    render(
      <StrictMode>
        <Watcher value="ChooseFiles" onChange={onChange} />
      </StrictMode>
    )

    // Assert
    expect(onChange.mock.calls).toEqual([])
  })

  test('calls once per change of the value, as of the render that changed it, and not on a render that keeps it', () => {
    // Arrange
    const onChange = vi.fn()
    const { rerender } = render(<Watcher value="ChooseFiles" onChange={onChange} />)

    // Act
    rerender(<Watcher value="Plan" onChange={onChange} />)
    rerender(<Watcher value="Plan" onChange={vi.fn()} />)
    rerender(<Watcher value="ChooseFiles" onChange={onChange} />)

    // Assert
    expect(onChange.mock.calls).toEqual([['Plan'], ['ChooseFiles']])
  })
})
