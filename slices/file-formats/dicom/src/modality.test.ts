import { describe, expect, it } from 'vite-plus/test'

import { Modality } from './index.ts'

describe('Modality.isDefinedTerm', () => {
  it('is true of a current and a retired Defined Term', () => {
    expect(['CT', 'SR', 'RTSTRUCT', 'ST'].map(Modality.isDefinedTerm)).toEqual([
      true,
      true,
      true,
      true,
    ])
  })

  it('is false of anything else, a term’s other spelling included', () => {
    expect(['Smith', 'ct', 'CT ', ''].map(Modality.isDefinedTerm)).toEqual([
      false,
      false,
      false,
      false,
    ])
  })
})
