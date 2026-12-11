import { describe, expect, it } from 'vite-plus/test'

import { detached, stored, tyraWire } from '../../testing/import-plan.test-helpers.ts'
import * as DifferencesMemo from './differences-memo.ts'
import { differencesOf } from './differences-of.ts'

/**
 * Covers the differences memo: the differences of two resources found once
 * per memo, as its equivalent literal references compare them.
 */

describe('DifferencesMemo.differencesOf', () => {
  it('should give back the same list for the same two resources, the differences its equivalent literal references find', () => {
    // Arrange
    const memo = DifferencesMemo.make([])
    const incoming = detached(tyraWire('tyra', { gender: 'female' }))
    const existing = stored({ ...tyraWire('tyra'), id: 'p-1' })

    // Act
    const [first, again] = [existing, existing].map((existingResource) =>
      DifferencesMemo.differencesOf(memo, incoming, existingResource)
    )

    // Assert
    expect({ isSame: first === again, differences: first }).toEqual({
      isSame: true,
      differences: differencesOf(incoming, existing, memo.equivalentLiteralReferences),
    })
  })

  it('should find the differences again for another memo, or another copy of a resource', () => {
    // Arrange
    const memo = DifferencesMemo.make([])
    const incoming = detached(tyraWire('tyra', { gender: 'female' }))
    const existing = stored({ ...tyraWire('tyra'), id: 'p-1' })
    const existingAgain = stored({ ...tyraWire('tyra'), id: 'p-1' })
    const held = DifferencesMemo.differencesOf(memo, incoming, existing)

    // Act
    const ofOtherMemo = DifferencesMemo.differencesOf(DifferencesMemo.make([]), incoming, existing)
    const ofOtherCopy = DifferencesMemo.differencesOf(memo, incoming, existingAgain)

    // Assert
    expect({
      otherMemoIsSame: ofOtherMemo === held,
      otherCopyIsSame: ofOtherCopy === held,
    }).toEqual({ otherMemoIsSame: false, otherCopyIsSame: false })
  })
})
