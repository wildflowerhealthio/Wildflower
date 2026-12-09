import { describe, expect, it } from 'vite-plus/test'

import { formatKinds, isFormatKind } from './index.ts'

describe('isFormatKind', () => {
  it('holds for every registered format and for no other string', () => {
    expect([...formatKinds, 'test', ''].map((key) => [key, isFormatKind(key)])).toEqual([
      ['har', true],
      ['lifelabs-pdf', true],
      ['dicom', true],
      ['test', false],
      ['', false],
    ])
  })
})
