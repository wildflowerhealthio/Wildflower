import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import { WidestLabel } from './widest-label.tsx'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('WidestLabel', () => {
  it('names its button by the shown label alone', () => {
    // Arrange / Act
    render(
      <button type="button">
        <WidestLabel alternates={['Import', 'Importing…']}>Import</WidestLabel>
      </button>
    )

    // Assert
    expect(screen.getByRole('button').textContent).toBe('ImportImportImporting…')
    expect(screen.getByRole('button', { name: 'Import' })).toBeDefined()
  })

  it('hides every alternate from the accessibility tree, beside the shown label it keeps', () => {
    // Arrange / Act
    const { container } = render(<WidestLabel alternates={['Show', 'Hide']}>Hide</WidestLabel>)

    // Assert
    const labels = Array.from(container.querySelectorAll('span > span'))
    expect(
      labels.map((label) => ({
        text: label.textContent,
        ariaHidden: label.getAttribute('aria-hidden'),
      }))
    ).toEqual([
      { text: 'Hide', ariaHidden: null },
      { text: 'Show', ariaHidden: 'true' },
      { text: 'Hide', ariaHidden: 'true' },
    ])
  })

  it('names its button by a shown label of parts, its alternates read by nothing', () => {
    // Arrange / Act
    render(
      <button type="button">
        <WidestLabel alternates={['Choose files to continue', 'Reading…']}>
          <span aria-hidden="true">◌</span>
          Reading…
        </WidestLabel>
      </button>
    )

    // Assert
    expect(screen.getByRole('button', { name: 'Reading…' })).toBeDefined()
  })

  it('passes other span props through, joining a caller’s class to its own', () => {
    // Arrange / Act
    const { container } = render(
      <WidestLabel id="import-label" className="extra-margin" alternates={['Import']}>
        Import
      </WidestLabel>
    )

    // Assert
    const stack = container.firstElementChild
    expect({
      id: stack?.id,
      hasCallerClass: stack?.classList.contains('extra-margin'),
      classCount: stack?.classList.length,
    }).toEqual({ id: 'import-label', hasCallerClass: true, classCount: 2 })
  })
})
