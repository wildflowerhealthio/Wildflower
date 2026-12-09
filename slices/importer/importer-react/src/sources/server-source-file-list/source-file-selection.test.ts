import { HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as SourceFileSelection from './source-file-selection.ts'

const noCap = Option.none<number>()
const capOf = (cap: number): Option.Option<number> => Option.some(cap)

describe('SourceFileSelection', () => {
  it('should add a source file, and take it away when toggled again', () => {
    // Arrange
    const selected = SourceFileSelection.toggled(noCap, SourceFileSelection.empty, 'a')

    // Act
    const unselected = SourceFileSelection.toggled(noCap, selected, 'a')

    // Assert
    expect(HashSet.toValues(selected)).toEqual(['a'])
    expect(HashSet.size(unselected)).toBe(0)
  })

  it('should replace the selection under a cap of one, never reaching the cap', () => {
    // Arrange
    const first = SourceFileSelection.toggled(capOf(1), SourceFileSelection.empty, 'a')

    // Act
    const second = SourceFileSelection.toggled(capOf(1), first, 'b')

    // Assert
    expect(HashSet.toValues(second)).toEqual(['b'])
    expect(SourceFileSelection.takesOne(capOf(1))).toBe(true)
    expect(SourceFileSelection.isCapReached(capOf(1), second)).toBe(false)
  })

  it('should keep the selection as it is once a cap of more than one is reached', () => {
    // Arrange
    const full = HashSet.make('a', 'b')

    // Act
    const toggled = SourceFileSelection.toggled(capOf(2), full, 'c')

    // Assert
    expect(SourceFileSelection.isCapReached(capOf(2), full)).toBe(true)
    expect(toggled).toBe(full)
  })

  it('should never reach a cap that is not there', () => {
    // Arrange
    const many = HashSet.make('a', 'b', 'c')

    // Act
    const reached = SourceFileSelection.isCapReached(noCap, many)

    // Assert
    expect(reached).toBe(false)
    expect(SourceFileSelection.takesOne(noCap)).toBe(false)
  })
})
