import { HashMap, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type { SourceFileRow } from '../../queries/source-files.ts'
import * as SourceFileSelection from './source-file-selection.ts'

const noCap = Option.none<number>()
const capOf = (cap: number): Option.Option<number> => Option.some(cap)

/** A HAR source file's row under `id`, with nothing else known. */
const rowOf = (id: string): SourceFileRow => ({
  id,
  format: 'har',
  title: Option.none(),
  lastUpdated: Option.none(),
  related: Option.none(),
})

const [a, b, c] = [rowOf('a'), rowOf('b'), rowOf('c')]

describe('SourceFileSelection', () => {
  it('should add a source file’s row, and take it away when toggled again', () => {
    // Arrange
    const selected = SourceFileSelection.toggled(noCap, SourceFileSelection.empty, a)

    // Act
    const unselected = SourceFileSelection.toggled(noCap, selected, a)

    // Assert
    expect(HashMap.toEntries(selected)).toEqual([['a', a]])
    expect(HashMap.size(unselected)).toBe(0)
  })

  it('should replace the selection under a cap of one, never reaching the cap', () => {
    // Arrange
    const first = SourceFileSelection.toggled(capOf(1), SourceFileSelection.empty, a)

    // Act
    const second = SourceFileSelection.toggled(capOf(1), first, b)

    // Assert
    expect(HashMap.toEntries(second)).toEqual([['b', b]])
    expect(SourceFileSelection.takesOne(capOf(1))).toBe(true)
    expect(SourceFileSelection.isCapReached(capOf(1), second)).toBe(false)
  })

  it('should keep the selection as it is once a cap of more than one is reached', () => {
    // Arrange
    const full = HashMap.make(['a', a], ['b', b])

    // Act
    const toggled = SourceFileSelection.toggled(capOf(2), full, c)

    // Assert
    expect(SourceFileSelection.isCapReached(capOf(2), full)).toBe(true)
    expect(toggled).toBe(full)
  })

  it('should never reach a cap that is not there', () => {
    // Arrange
    const many = HashMap.make(['a', a], ['b', b], ['c', c])

    // Act
    const reached = SourceFileSelection.isCapReached(noCap, many)

    // Assert
    expect(reached).toBe(false)
    expect(SourceFileSelection.takesOne(noCap)).toBe(false)
  })

  it('should give the selected rows in the order listed, then those no longer listed', () => {
    // Arrange — c was ticked on a page the list no longer holds
    const selection = HashMap.make(['c', c], ['b', b], ['a', a])

    // Act
    const ordered = SourceFileSelection.inListedOrder(selection, [a, rowOf('x'), b])

    // Assert
    expect(ordered).toEqual([a, b, c])
  })
})
