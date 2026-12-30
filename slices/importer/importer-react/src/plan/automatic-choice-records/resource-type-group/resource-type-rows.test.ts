import { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  automaticChoiceRowsOf,
  combinedPairOf,
  observationPlanOf,
  observationRowsOf,
  reviewedPlanOf,
} from '../../plan.test-helpers.ts'
import { fileSetLine, recordGroupLine } from '../../wording/plan-text.ts'
import * as ResourceTypeRows from './resource-type-rows.ts'

describe('ResourceTypeRows.fromRows', () => {
  it('counts a record combined with one nothing is decided for as combined, not open, as the plan’s totals do', () => {
    // Arrange — b.har's Tyra decided automatically, combined into a.har's, which needs a decision
    const { plan } = combinedPairOf(Option.none())
    const review = reviewedPlanOf(plan)
    const rows = automaticChoiceRowsOf(review)

    // Act
    const { counts } = ResourceTypeRows.fromRows('Patient', rows)

    // Assert
    expect({
      labels: rows.map(({ label }) => label),
      line: recordGroupLine(counts),
      addsUp: PlanTotals.recordsOf(counts) === rows.length,
      fileLines: review.totals.fileSets.map(({ counts: fileCounts }) => fileSetLine(fileCounts)),
    }).toEqual({
      labels: ['CombinedIntoUndecidedRecord'],
      line: '1 combined',
      addsUp: true,
      fileLines: ['1 record · 1 open', '1 record · 1 combined'],
    })
  })
})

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
