import { describe, expect, it } from 'vite-plus/test'

import { widestCountUpTo, widestLabel } from './widest-label.ts'

describe('widestLabel', () => {
  it('gives a control every label of words on a line of its own, and its busy label apart', () => {
    // Arrange / Act
    const props = widestLabel({
      labels: ['Choose files to continue', 'Continue with 1 file', 'Continue with 88 files'],
      busyLabel: 'Reading…',
    })

    // Assert
    expect(props).toEqual({
      'data-widest-labels':
        'Choose files to continue\nContinue with 1 file\nContinue with 88 files',
      'data-widest-busy-label': 'Reading…',
    })
  })

  it('gives a control that is never busy no busy label', () => {
    // Arrange / Act
    const props = widestLabel({ labels: ['Show', 'Hide'] })

    // Assert
    expect(props).toEqual({
      'data-widest-labels': 'Show\nHide',
      'data-widest-busy-label': undefined,
    })
  })
})

describe('widestCountUpTo', () => {
  it('has as many digits as the most it counts up to, every one an 8', () => {
    // Arrange / Act / Assert
    expect([0, 9, 10, 240, 1000].map(widestCountUpTo)).toEqual([8, 8, 88, 888, 8888])
  })
})
