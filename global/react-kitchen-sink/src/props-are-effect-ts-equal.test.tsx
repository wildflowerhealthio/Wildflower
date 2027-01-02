import { render } from '@testing-library/react'
import { Data, Option } from 'effect'
import { memo } from 'react'
import { describe, expect, it } from 'vite-plus/test'

import { propsAreEffectTsEqual } from './props-are-effect-ts-equal.ts'

describe('propsAreEffectTsEqual', () => {
  it('holds props whose values are equal Data values, Options and primitives equal', () => {
    // Arrange
    const before = { point: Data.struct({ x: 1 }), shown: Option.some('a'), label: 'a', count: 1 }
    const after = { point: Data.struct({ x: 1 }), shown: Option.some('a'), label: 'a', count: 1 }

    // Act
    const isEqual = propsAreEffectTsEqual(before, after)

    // Assert
    expect(isEqual).toBe(true)
  })

  it('holds props unequal when one differs in value, or a plain object or function is another', () => {
    // Arrange
    const onClick = (): void => {}
    const base = { point: Data.struct({ x: 1 }), plain: { x: 1 }, onClick }

    // Act
    const answers = [
      propsAreEffectTsEqual(base, { ...base, point: Data.struct({ x: 2 }) }),
      propsAreEffectTsEqual(base, { ...base, plain: { x: 1 } }),
      propsAreEffectTsEqual(base, { ...base, onClick: (): void => {} }),
      propsAreEffectTsEqual(base, { ...base }),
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
    const isEqual = propsAreEffectTsEqual(before, after)

    // Assert
    expect(isEqual).toBe(false)
  })

  it('holds props with a key the other lacks unequal', () => {
    // Arrange
    const before: { readonly a: number; readonly b?: number } = { a: 1 }
    const after: { readonly a: number; readonly b?: number } = { a: 1, b: 2 }

    // Act
    const answers = [propsAreEffectTsEqual(before, after), propsAreEffectTsEqual(after, before)]

    // Assert
    expect(answers).toEqual([false, false])
  })

  it('holds numbers equal as React.memo does: NaN is NaN, and 0 is not -0', () => {
    // Act
    const answers = [
      propsAreEffectTsEqual({ count: Number.NaN }, { count: Number.NaN }),
      propsAreEffectTsEqual({ count: 0 }, { count: -0 }),
      propsAreEffectTsEqual({ count: 2 }, { count: 2 }),
    ]

    // Assert
    expect(answers).toEqual([true, false, true])
  })

  it('leaves a memoised component alone when its parent renders it again with equal Data props', () => {
    // Arrange
    let renders = 0
    const Shown = memo(({ point }: { readonly point: { readonly x: number } }) => {
      renders += 1
      return <span>{point.x}</span>
    }, propsAreEffectTsEqual)
    const { rerender } = render(<Shown point={Data.struct({ x: 1 })} />)

    // Act
    rerender(<Shown point={Data.struct({ x: 1 })} />)
    const afterEqual = renders
    rerender(<Shown point={Data.struct({ x: 2 })} />)

    // Assert
    expect([afterEqual, renders]).toEqual([1, 2])
  })
})
