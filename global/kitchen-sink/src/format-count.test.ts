import { FastCheck as fc } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import { formatCount } from './index.ts'
import { numRunsFor } from './test/num-runs-for.ts'

describe('formatCount', () => {
  test('one takes the singular, whichever plural is given', () => {
    expect(formatCount(1, 'resource')).toBe('1 resource')
    expect(formatCount(1, 'person', 'people')).toBe('1 person')
  })

  test('any other count, zero included, takes the plural, an added "s" by default', () => {
    fc.assert(
      fc.property(fc.oneof(fc.constant(0), fc.integer({ min: 2 })), (count) => {
        expect(formatCount(count, 'resource')).toBe(`${count} resources`)
        expect(formatCount(count, 'person', 'people')).toBe(`${count} people`)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
