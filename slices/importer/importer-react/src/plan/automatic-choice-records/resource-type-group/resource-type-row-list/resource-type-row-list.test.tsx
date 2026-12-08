import { cleanup, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { renderInPlanContexts } from '../../../plan-contexts.test-helpers.tsx'
import { observationPlanOf, observationRowsOf } from '../../../plan.test-helpers.ts'
import { sameAsExistingLine, showMoreLabel } from '../../../wording/plan-text.ts'
import { ResourceTypeRowList } from './resource-type-row-list.tsx'

/** How many rows show, each by its choice. */
const shownRowCount = (): number => screen.getAllByRole('combobox').length

/** The button that shows and hides the rows the same as existing ones. */
const foldButton = (): HTMLElement =>
  screen.getByRole('button', { name: new RegExp(sameAsExistingLine(2), 'u') })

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
      unfolded: { rows: shownRowCount(), foldExpanded: foldButton().getAttribute('aria-expanded') },
    }).toEqual({
      firstPage: { rows: 6, showMore: true, foldExpanded: 'false' },
      secondPage: 26,
      everyListed: { rows: 30, showMore: null },
      unfolded: { rows: 32, foldExpanded: 'true' },
    })
  })
})
