import { Option, pipe } from 'effect'
import { describe, expect, it, vi } from 'vite-plus/test'

import { someIfTrue } from './index.ts'

describe('someIfTrue', () => {
  it('is Some of what make gives for true', () => {
    expect(someIfTrue(true, () => 'made')).toEqual(Option.some('made'))
  })

  it('is None for false, and make is not called', () => {
    // Arrange
    const make = vi.fn(() => 'made')

    // Act
    const result = someIfTrue(false, make)

    // Assert
    expect({ result, calls: make.mock.calls.length }).toEqual({ result: Option.none(), calls: 0 })
  })

  it('takes the condition last in a pipe', () => {
    // Arrange
    const conditions = [true, false]

    // Act
    const results = conditions.map((condition) =>
      pipe(
        condition,
        someIfTrue(() => 'made')
      )
    )

    // Assert
    expect(results).toEqual([Option.some('made'), Option.none()])
  })
})
