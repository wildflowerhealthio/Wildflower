import { describe, expect, it } from 'vite-plus/test'

import { MatchGrade } from './index.ts'

describe('MatchGrade.isPresumedMatch', () => {
  it.each([
    { grade: 'certain', expected: true },
    { grade: 'probable', expected: true },
    { grade: 'possible', expected: false },
    { grade: 'certainly-not', expected: false },
  ] as const)('should give $expected for $grade', ({ grade, expected }) => {
    expect(MatchGrade.isPresumedMatch(grade)).toBe(expected)
  })
})
