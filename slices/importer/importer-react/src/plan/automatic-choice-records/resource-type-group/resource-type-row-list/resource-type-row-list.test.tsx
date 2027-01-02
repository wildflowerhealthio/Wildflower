import { cleanup, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { RecordChoice, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import { type Review, ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr } from 'effect'
import { createRef, type JSX, useRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  importActionsOf,
  PlanContexts,
  renderInPlanContexts,
} from '../../../plan-contexts.test-helpers.tsx'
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

/** `review` after `event`, as the Review machine makes it. */
const afterEvent = (review: Review, event: ReviewMachine.Event): Review => {
  const outcome = ReviewMachine.apply({
    state: { review, choicesNotCarriedOver: [], editsNotCarriedOver: [] },
    event,
  })
  if (outcome._tag !== 'Continues') throw new Error('A choice continues the review')
  return outcome.destination.review
}

/** `review` with Don't add chosen for the records `designations` name, as the Review machine makes it. */
const withNotAdded = (review: Review, ...designations: readonly string[]): Review =>
  afterEvent(
    review,
    ReviewMachine.Event.ChoiceMade({
      keys: review.plan.entries
        .filter(({ record }) => designations.includes(record.designation))
        .map(RecordKeyed.keyOf),
      choice: RecordChoice.DontAdd(),
    })
  )

/**
 * The list over a review it holds, under its group's heading, focusable from
 * script: a choice or a reset in it is applied as the Review machine applies
 * it, and resolves `Changed`.
 */
const ReviewedRowList = ({ initial }: { readonly initial: Review }): JSX.Element => {
  const [review, setReview] = useState(initial)
  const heading = useRef<HTMLHeadingElement>(null)
  const [actions] = useState(() =>
    importActionsOf({
      makeChoice: (keys, choice) => {
        setReview((current) =>
          afterEvent(current, ReviewMachine.Event.ChoiceMade({ keys: [...keys], choice }))
        )
        return Promise.resolve('Changed' as const)
      },
      resetChoices: (keys) => {
        setReview((current) =>
          afterEvent(current, ReviewMachine.Event.ChoicesReset({ keys: [...keys] }))
        )
        return Promise.resolve('Changed' as const)
      },
    })
  )
  return (
    <PlanContexts actions={actions}>
      <h4 ref={heading} tabIndex={-1}>
        Observations
      </h4>
      <ResourceTypeRowList
        rows={observationRowsOfReview(review)}
        openExistingRecordPicker={vi.fn()}
        fallbackFocus={heading}
      />
    </PlanContexts>
  )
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
        fallbackFocus={createRef()}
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
        fallbackFocus={createRef()}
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
        fallbackFocus={createRef()}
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

  it('moves focus to the group’s heading when a reset sorts its row off the shown page', async () => {
    // Arrange — seven new Observations, every one not added, so each is changed and listed
    const designations = Arr.makeBy(7, (index) => `Observation/new-${index}`)
    render(
      <ReviewedRowList
        initial={withNotAdded(reviewedPlanOf(observationPlanOf(7, 0)), ...designations)}
      />
    )
    const [top] = screen.getAllByRole('button', { name: 'Reset' })
    if (top === undefined) throw new Error('Every row is changed')

    // Act — reset the top row, which sorts it after the six still changed, past the first page
    top.focus()
    await userEvent.keyboard('{Enter}')

    // Assert
    expect({
      isShown: top.isConnected,
      showMore: showMoreNames(),
      focused: document.activeElement,
    }).toEqual({
      isShown: false,
      showMore: [showMoreLabel(1)],
      focused: screen.getByRole('heading', { name: 'Observations' }),
    })
  })

  it('moves focus to the group’s heading when a choice puts its row back into the closed fold', async () => {
    // Arrange — one new Observation, and two the same as stored ones, the first not added
    render(
      <ReviewedRowList
        initial={withNotAdded(reviewedPlanOf(observationPlanOf(1, 2)), 'Observation/same-1')}
      />
    )
    const [choice] = screen.getAllByRole('combobox')
    if (choice === undefined) throw new Error('The changed row is listed first')

    // Act — choose its suggestion again, its stored record
    const [suggestion] = within(choice).getAllByRole('option', { name: /^Use /u })
    if (suggestion === undefined) throw new Error('The row offers its stored record')
    await userEvent.selectOptions(choice, suggestion)

    // Assert
    expect({
      isShown: choice.isConnected,
      foldExpanded: foldButton(2).getAttribute('aria-expanded'),
      focused: document.activeElement,
    }).toEqual({
      isShown: false,
      foldExpanded: 'false',
      focused: screen.getByRole('heading', { name: 'Observations' }),
    })
  })

  it('keeps the folded rows shown when a choice moves one of them to the listed rows', async () => {
    // Arrange — one new Observation and seven the same as stored ones, unfolded to the second page
    const before = reviewedPlanOf(observationPlanOf(1, 7))
    const { rerender } = renderInPlanContexts(
      <ResourceTypeRowList
        rows={observationRowsOfReview(before)}
        openExistingRecordPicker={vi.fn()}
        fallbackFocus={createRef()}
      />
    )
    await userEvent.click(foldButton(7))
    await userEvent.click(screen.getByRole('button', { name: showMoreLabel(3) }))

    // Act — Don't add for the first folded one, which lists it
    rerender(
      <ResourceTypeRowList
        rows={observationRowsOfReview(withNotAdded(before, 'Observation/same-1'))}
        openExistingRecordPicker={vi.fn()}
        fallbackFocus={createRef()}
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
