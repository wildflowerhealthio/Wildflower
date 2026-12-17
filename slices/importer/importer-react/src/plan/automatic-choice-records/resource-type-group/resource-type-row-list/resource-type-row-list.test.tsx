import { cleanup, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { RecordChoice, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import { type Review, ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { renderInPlanContexts } from '../../../plan-contexts.test-helpers.tsx'
import {
  observationPlanOf,
  observationRowsOf,
  observationRowsOfReview,
  reviewedPlanOf,
} from '../../../plan.test-helpers.ts'
import { sameAsExistingLine, showMoreLabel } from '../../../wording/plan-text.ts'
import type * as ResourceTypeRows from '../resource-type-rows.ts'
import { ResourceTypeRowList } from './resource-type-row-list.tsx'

/** How many rows show, each by its choice. */
const shownRowCount = (): number => screen.getAllByRole('combobox').length

/** The button that shows and hides the `folded` rows the same as existing ones. */
const foldButton = (folded = 2): HTMLElement =>
  screen.getByRole('button', { name: new RegExp(sameAsExistingLine(folded), 'u') })

/** Every "Show N more" button, by its name. */
const showMoreNames = (): readonly string[] =>
  screen
    .queryAllByRole('button', { name: /^Show \d+ more$/u })
    .map((button) => button.textContent ?? '')

/** `review` with Don't add chosen for the record `designation` names, as the Review machine makes it. */
const withNotAdded = (review: Review, designation: string): Review => {
  const entry = Option.getOrThrow(
    Arr.findFirst(review.plan.entries, ({ record }) => record.designation === designation)
  )
  const outcome = ReviewMachine.apply({
    state: { review, choicesNotKept: [], editsNotKept: [] },
    event: ReviewMachine.Event.ChoiceMade({
      keys: [RecordKeyed.keyOf(entry)],
      choice: RecordChoice.DontAdd(),
    }),
  })
  if (outcome._tag !== 'Continues') throw new Error('A choice continues the review')
  return outcome.destination.review
}

// Folded rows page three at a time here, so a page and the next take a few
// rows to render; `ResourceTypeRows.pageOf`'s tests pin the real page size.
vi.mock('../resource-type-rows.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof ResourceTypeRows>()),
  FOLDED_PAGING: { firstPageSize: 3, pageSize: 3 },
}))

afterEach(cleanup)

describe('ResourceTypeRowList', () => {
  it('shows the first page of listed rows, more on Show more, and the folded rows while its fold is open', async () => {
    // Arrange — thirty new Observations and two the same as stored ones
    renderInPlanContexts(
      <ResourceTypeRowList
        rows={observationRowsOf(observationPlanOf(30, 2))}
        openExistingRecordPicker={vi.fn()}
      />
    )
    const firstPage = {
      rows: shownRowCount(),
      showMore: screen.getByRole('button', { name: showMoreLabel(20) }) !== null,
      foldExpanded: foldButton().getAttribute('aria-expanded'),
    }

    // Act
    await userEvent.click(screen.getByRole('button', { name: showMoreLabel(20) }))
    const secondPage = shownRowCount()
    await userEvent.click(screen.getByRole('button', { name: showMoreLabel(4) }))
    const everyListed = {
      rows: shownRowCount(),
      showMore: screen.queryByRole('button', { name: /^Show \d+ more$/u }),
    }
    await userEvent.click(foldButton())

    // Assert
    expect({
      firstPage,
      secondPage,
      everyListed,
      unfolded: {
        rows: shownRowCount(),
        showMore: showMoreNames(),
        foldExpanded: foldButton().getAttribute('aria-expanded'),
      },
    }).toEqual({
      firstPage: { rows: 6, showMore: true, foldExpanded: 'false' },
      secondPage: 26,
      everyListed: { rows: 30, showMore: null },
      unfolded: { rows: 32, showMore: [], foldExpanded: 'true' },
    })
  })

  it('unfolds a page of folded rows, more on their own Show more, and folds back to the first page', async () => {
    // Arrange — one new Observation and seven the same as stored ones
    renderInPlanContexts(
      <ResourceTypeRowList
        rows={observationRowsOf(observationPlanOf(1, 7))}
        openExistingRecordPicker={vi.fn()}
      />
    )

    // Act
    await userEvent.click(foldButton(7))
    const firstPage = { rows: shownRowCount(), showMore: showMoreNames() }
    const showMore = screen.getByRole('button', { name: showMoreLabel(3) })
    await userEvent.click(showMore)
    const secondPage = {
      rows: shownRowCount(),
      showMore: showMoreNames(),
      showMoreFocused: document.activeElement === showMore,
    }
    await userEvent.click(showMore)
    const everyFolded = { rows: shownRowCount(), showMore: showMoreNames() }
    await userEvent.click(foldButton(7))
    const foldedAgain = shownRowCount()
    await userEvent.click(foldButton(7))

    // Assert
    expect({
      firstPage,
      secondPage,
      everyFolded,
      foldedAgain,
      unfoldedAgain: { rows: shownRowCount(), showMore: showMoreNames() },
    }).toEqual({
      firstPage: { rows: 4, showMore: [showMoreLabel(3)] },
      secondPage: { rows: 7, showMore: [showMoreLabel(1)], showMoreFocused: true },
      everyFolded: { rows: 8, showMore: [] },
      foldedAgain: 1,
      unfoldedAgain: { rows: 4, showMore: [showMoreLabel(3)] },
    })
  })

  it('moves focus to the first row it shows when the last Show more takes itself away', async () => {
    // Arrange — thirty new Observations and seven the same as stored ones
    renderInPlanContexts(
      <ResourceTypeRowList
        rows={observationRowsOf(observationPlanOf(30, 7))}
        openExistingRecordPicker={vi.fn()}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: showMoreLabel(20) }))

    // Act — the last page of listed rows, then of folded ones, each by keyboard
    screen.getByRole('button', { name: showMoreLabel(4) }).focus()
    await userEvent.keyboard('{Enter}')
    const afterListed = document.activeElement === screen.getAllByRole('combobox')[26]
    await userEvent.click(foldButton(7))
    await userEvent.click(screen.getByRole('button', { name: showMoreLabel(3) }))
    screen.getByRole('button', { name: showMoreLabel(1) }).focus()
    await userEvent.keyboard('{Enter}')
    const afterFolded = document.activeElement === screen.getAllByRole('combobox')[36]

    // Assert — the 27th listed row's choice, then the 7th folded row's
    expect({ afterListed, afterFolded }).toEqual({ afterListed: true, afterFolded: true })
  })

  it('keeps the folded rows shown when a choice moves one of them to the listed rows', async () => {
    // Arrange — one new Observation and seven the same as stored ones, unfolded to the second page
    const before = reviewedPlanOf(observationPlanOf(1, 7))
    const { rerender } = renderInPlanContexts(
      <ResourceTypeRowList
        rows={observationRowsOfReview(before)}
        openExistingRecordPicker={vi.fn()}
      />
    )
    await userEvent.click(foldButton(7))
    await userEvent.click(screen.getByRole('button', { name: showMoreLabel(3) }))

    // Act — Don't add for the first folded one, which lists it
    rerender(
      <ResourceTypeRowList
        rows={observationRowsOfReview(withNotAdded(before, 'Observation/same-1'))}
        openExistingRecordPicker={vi.fn()}
      />
    )

    // Assert — the two listed, then the six still folded, all shown by the two pages
    expect({
      rows: shownRowCount(),
      showMore: showMoreNames(),
      foldExpanded: foldButton(6).getAttribute('aria-expanded'),
    }).toEqual({ rows: 8, showMore: [], foldExpanded: 'true' })
  })
})
