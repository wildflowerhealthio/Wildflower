import { Option } from 'effect'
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
  contentHash: Option.none(),
  lastUpdated: Option.none(),
  relatedReference: Option.none(),
})

const [a, b, c] = [rowOf('a'), rowOf('b'), rowOf('c')]

/** The rows the server lists, in its order. */
const listed = [a, b, c]

describe('SourceFileSelection', () => {
  it('should add a source file’s row, and take it away when toggled again', () => {
    // Arrange
    const selected = SourceFileSelection.toggled(noCap, listed, SourceFileSelection.empty, a)

    // Act
    const unselected = SourceFileSelection.toggled(noCap, listed, selected, a)

    // Assert
    expect(selected).toEqual([a])
    expect(unselected).toEqual([])
  })

  it('should hold the rows in the order the server lists them, not the order ticked', () => {
    // Arrange
    const ticked = [c, a, b]

    // Act
    const selection = ticked.reduce(
      (selected, row) => SourceFileSelection.toggled(noCap, listed, selected, row),
      SourceFileSelection.empty
    )

    // Assert
    expect(selection).toEqual([a, b, c])
  })

  it('should keep the place of a selected row the list no longer holds', () => {
    // Arrange — x was ticked between a and c on a page the list no longer holds
    const x = rowOf('x')
    const selection = [a, x, c]

    // Act
    const withB = SourceFileSelection.toggled(noCap, listed, selection, b)

    // Assert
    expect(withB).toEqual([a, x, b, c])
  })

  it('should replace the selection under a cap of one, never reaching the cap', () => {
    // Arrange
    const first = SourceFileSelection.toggled(capOf(1), listed, SourceFileSelection.empty, a)

    // Act
    const second = SourceFileSelection.toggled(capOf(1), listed, first, b)

    // Assert
    expect(second).toEqual([b])
    expect(SourceFileSelection.takesOne(capOf(1))).toBe(true)
    expect(SourceFileSelection.isCapReached(capOf(1), second)).toBe(false)
  })

  it('should keep the selection as it is once a cap of more than one is reached', () => {
    // Arrange
    const full = [a, b]

    // Act
    const toggled = SourceFileSelection.toggled(capOf(2), listed, full, c)

    // Assert
    expect(SourceFileSelection.isCapReached(capOf(2), full)).toBe(true)
    expect(toggled).toBe(full)
  })

  it('should never reach a cap that is not there', () => {
    // Arrange
    const many = [a, b, c]

    // Act
    const reached = SourceFileSelection.isCapReached(noCap, many)

    // Assert
    expect(reached).toBe(false)
    expect(SourceFileSelection.takesOne(noCap)).toBe(false)
  })
})
