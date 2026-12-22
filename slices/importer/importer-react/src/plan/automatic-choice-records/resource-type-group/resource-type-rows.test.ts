import { Array as Arr, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { observationPlanOf, observationRowsOf } from '../../plan.test-helpers.ts'
import * as AutomaticChoiceRecordRows from '../automatic-choice-record-row/automatic-choice-record-rows.ts'
import * as ResourceTypeRows from './resource-type-rows.ts'

describe('ResourceTypeRows.pageOf', () => {
  it('shows the first page of listed rows, then twenty more on each Show more, then none', () => {
    // Arrange — thirty new Observations and two the same as stored ones
    const observationRows = observationRowsOf(observationPlanOf(30, 2))

    // Act
    const pages = [6, 26, 46].map((shownCount) =>
      ResourceTypeRows.pageOf(ResourceTypeRows.LISTED_PAGING, observationRows.listed, shownCount)
    )

    // Assert
    expect(pages.map(({ shownRows, moreCount }) => [shownRows.length, moreCount])).toEqual([
      [6, 20],
      [26, 4],
      [30, 0],
    ])
    expect(pages[0]?.shownRows).toEqual(observationRows.listed.slice(0, 6))
  })

  it('shows a row that needs a decision whatever page it is on, and counts it among those shown', () => {
    // Arrange — ten new Observations, the eighth waiting on the reviewer
    const { listed } = observationRowsOf(observationPlanOf(10, 0))
    const waiting = (row: AutomaticChoiceRecordRows.Row): AutomaticChoiceRecordRows.Row => {
      const { entry, referrers, title, detail, reasonLine, possibleMerges } = row
      return AutomaticChoiceRecordRows.rowFromParts({
        entry,
        label: 'Open',
        referrers,
        title,
        detail,
        reasonLine,
        possibleMerges,
      })
    }
    const rows = listed.map((row, index) => (index === 7 ? waiting(row) : row))

    // Act
    const { shownRows, moreCount } = ResourceTypeRows.pageOf(
      ResourceTypeRows.LISTED_PAGING,
      rows,
      6
    )

    // Assert
    expect({ shown: shownRows.map((row) => rows.indexOf(row)), moreCount }).toEqual({
      shown: [0, 1, 2, 3, 4, 5, 7],
      moreCount: 3,
    })
  })

  it('shows the first 750 folded rows, then 750 more on each Show more, then none', () => {
    // Arrange — 1,800 folded rows and 750, each the one row of an Observation the same as a stored one
    const foldedRow = Option.getOrThrow(Arr.head(observationRowsOf(observationPlanOf(1, 1)).folded))
    const foldedRows = Arr.replicate(foldedRow, 1800)
    const onePageOfFoldedRows = Arr.replicate(foldedRow, 750)

    // Act
    const pages = [750, 1500, 2250].map((shownCount) =>
      ResourceTypeRows.pageOf(ResourceTypeRows.FOLDED_PAGING, foldedRows, shownCount)
    )
    const onePage = ResourceTypeRows.pageOf(
      ResourceTypeRows.FOLDED_PAGING,
      onePageOfFoldedRows,
      750
    )

    // Assert
    expect(
      [...pages, onePage].map(({ shownRows, moreCount }) => [shownRows.length, moreCount])
    ).toEqual([
      [750, 750],
      [1500, 300],
      [1800, 0],
      [750, 0],
    ])
  })
})
