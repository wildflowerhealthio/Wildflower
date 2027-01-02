import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vite-plus/test'

import { useLatestAsRef } from './use-latest-as-ref.ts'

describe('useLatestAsRef', () => {
  it('holds the value of each commit in the one ref', () => {
    // Arrange
    const { result, rerender } = renderHook(
      ({ value }: { readonly value: string }) => useLatestAsRef(value),
      { initialProps: { value: 'first' } }
    )
    const ref = result.current
    const atFirst = ref.current

    // Act
    rerender({ value: 'second' })

    // Assert
    expect({ atFirst, atSecond: ref.current, sameRef: result.current === ref }).toEqual({
      atFirst: 'first',
      atSecond: 'second',
      sameRef: true,
    })
  })
})
