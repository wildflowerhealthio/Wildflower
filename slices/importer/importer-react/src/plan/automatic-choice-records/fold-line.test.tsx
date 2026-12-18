import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { computeAccessibleName } from 'dom-accessibility-api'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { HIDE_LABEL, SHOW_LABEL } from '../wording/plan-text.ts'
import { FoldLine } from './fold-line.tsx'

afterEach(cleanup)

describe('FoldLine', () => {
  it('says what it folds and Show while folded, Hide once unfolded, and toggles on a click', async () => {
    // Arrange
    const toggle = vi.fn()
    const { rerender } = render(
      <FoldLine line="6 routine notes" isUnfolded={false} onToggle={toggle} />
    )
    const folded = screen.getByRole('button')
    const foldedLook = {
      name: computeAccessibleName(folded),
      expanded: folded.getAttribute('aria-expanded'),
    }

    // Act
    await userEvent.click(folded)
    rerender(<FoldLine line="6 routine notes" isUnfolded onToggle={toggle} />)
    const unfolded = screen.getByRole('button')

    // Assert
    expect({
      folded: foldedLook,
      unfolded: {
        name: computeAccessibleName(unfolded),
        expanded: unfolded.getAttribute('aria-expanded'),
      },
      toggles: toggle.mock.calls.length,
    }).toEqual({
      folded: { name: `6 routine notes${SHOW_LABEL}`, expanded: 'false' },
      unfolded: { name: `6 routine notes${HIDE_LABEL}`, expanded: 'true' },
      toggles: 1,
    })
  })
})
