import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Option } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { SetRepsChoices } from './set-reps-choices.tsx'

describe('SetRepsChoices', () => {
  afterEach(cleanup)

  it('should show a count far past the plan as one button, and still let it be put right', () => {
    // Arrange
    const onChoose = vi.fn()

    // Act
    render(
      <SetRepsChoices
        exerciseName="Squat"
        setIndex={0}
        setReps={100_000}
        repsAskedFor={5}
        domId="choices"
        onChoose={onChoose}
      />
    )

    // Assert: 0 to 99, the count recorded, and "Not done"
    expect(screen.getAllByRole('button')).toHaveLength(102)
    expect(screen.getByRole('button', { name: '100000', pressed: true })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '5' }))
    expect(onChoose).toHaveBeenCalledExactlyOnceWith(Option.some(5))
  })

  it('should ignore Enter held down in the row, and no other key', () => {
    // Arrange
    render(
      <SetRepsChoices
        exerciseName="Squat"
        setIndex={0}
        setReps={5}
        repsAskedFor={5}
        domId="choices"
        onChoose={vi.fn()}
      />
    )
    const more = screen.getByRole('button', { name: 'More: up to 10 reps' })

    // Act
    const isPressLeftToBrowser = fireEvent.keyDown(more, { key: 'Enter' })
    const isRepeatLeftToBrowser = fireEvent.keyDown(more, { key: 'Enter', repeat: true })
    const isTabRepeatLeftToBrowser = fireEvent.keyDown(more, { key: 'Tab', repeat: true })

    // Assert
    expect(isPressLeftToBrowser).toBe(true)
    expect(isRepeatLeftToBrowser).toBe(false)
    expect(isTabRepeatLeftToBrowser).toBe(true)
  })
})
