import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { afterNextPaint } from './after-next-paint.ts'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'setTimeout'] })
})

afterEach(() => {
  vi.useRealTimers()
})

/** Whether `promise` has resolved once the microtasks queued so far have run. */
const isResolved = async (promise: Promise<void>): Promise<boolean> => {
  let resolved = false
  void promise.then(() => {
    resolved = true
  })
  await Promise.resolve()
  await Promise.resolve()
  return resolved
}

describe('afterNextPaint', () => {
  it('should resolve in a task after the next animation frame, not before', async () => {
    // Arrange
    const painted = afterNextPaint()

    // Act
    const beforeFrame = await isResolved(painted)
    vi.advanceTimersToNextFrame()
    const atFrame = await isResolved(painted)
    vi.runOnlyPendingTimers()
    const afterFrame = await isResolved(painted)

    // Assert
    expect({ beforeFrame, atFrame, afterFrame }).toEqual({
      beforeFrame: false,
      atFrame: false,
      afterFrame: true,
    })
  })
})
