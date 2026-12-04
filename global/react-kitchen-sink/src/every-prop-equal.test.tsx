import { render } from '@testing-library/react'
import { Data, Option } from 'effect'
import { memo } from 'react'
import { describe, expect, it } from 'vite-plus/test'

import { everyPropEqual } from './every-prop-equal.ts'

describe('everyPropEqual', () => {
  it('holds props whose values are equal Data values, Options and primitives equal', () => {
    // Arrange
    const before = { point: Data.struct({ x: 1 }), shown: Option.some('a'), label: 'a', count: 1 }
    const after = { point: Data.struct({ x: 1 }), shown: Option.some('a'), label: 'a', count: 1 }

    // Act
    const isEqual = everyPropEqual(before, after)

    // Assert
    expect(isEqual).toBe(true)
  })

  it('holds props unequal when one differs in value, or a plain object or function is another', () => {
    // Arrange
    const onClick = (): void => {}
    const base = { point: Data.struct({ x: 1 }), plain: { x: 1 }, onClick }

    // Act
    const answers = [
      everyPropEqual(base, { ...base, point: Data.struct({ x: 2 }) }),
      everyPropEqual(base, { ...base, plain: { x: 1 } }),
      everyPropEqual(base, { ...base, onClick: (): void => {} }),
      everyPropEqual(base, { ...base }),
    ]

    // Assert
    expect(answers).toEqual([false, false, false, true])
  })

  it('holds props with as many keys but other keys unequal', () => {
    // Arrange
    const before: { readonly a: number; readonly b?: undefined; readonly c?: undefined } = {
      a: 1,
      b: undefined,
    }
    const after: { readonly a: number; readonly b?: undefined; readonly c?: undefined } = {
      a: 1,
      c: undefined,
    }

    // Act
    const isEqual = everyPropEqual(before, after)

    // Assert
    expect(isEqual).toBe(false)
  })

  it('holds props with a key the other lacks unequal', () => {
    // Arrange
    const before: { readonly a: number; readonly b?: number } = { a: 1 }
    const after: { readonly a: number; readonly b?: number } = { a: 1, b: 2 }

    // Act
    const answers = [everyPropEqual(before, after), everyPropEqual(after, before)]

    // Assert
    expect(answers).toEqual([false, false])
  })

  it('leaves a memoised component alone when its parent renders it again with equal Data props', () => {
    // Arrange
    let renders = 0
    const Shown = memo(({ point }: { readonly point: { readonly x: number } }) => {
      renders += 1
      return <span>{point.x}</span>
    }, everyPropEqual)
    const { rerender } = render(<Shown point={Data.struct({ x: 1 })} />)

    // Act
    rerender(<Shown point={Data.struct({ x: 1 })} />)
    const afterEqual = renders
    rerender(<Shown point={Data.struct({ x: 2 })} />)

    // Assert
    expect([afterEqual, renders]).toEqual([1, 2])
  })
})
