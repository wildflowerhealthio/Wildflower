import { render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import { InlineSpinner } from './inline-spinner.tsx'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('InlineSpinner', () => {
  it('is hidden from assistive technology, leaving busy to its control', () => {
    // Arrange / Act
    const { container } = render(<InlineSpinner />)

    // Assert
    expect(container.querySelector('span')?.getAttribute('aria-hidden')).toBe('true')
  })

  it('passes other span props through, joining a caller’s class to its own', () => {
    // Arrange / Act
    const { container } = render(<InlineSpinner id="busy-mark" className="extra-margin" />)

    // Assert
    const spinner = container.querySelector('span')
    expect({
      id: spinner?.id,
      hasCallerClass: spinner?.classList.contains('extra-margin'),
      classCount: spinner?.classList.length,
    }).toEqual({ id: 'busy-mark', hasCallerClass: true, classCount: 2 })
  })
})
