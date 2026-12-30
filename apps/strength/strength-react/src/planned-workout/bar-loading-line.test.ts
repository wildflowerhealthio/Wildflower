import { BarLoading, Load } from '@wildflowerhealthio/strength-core'
import { made } from '@wildflowerhealthio/strength-core/test-helpers'
import { describe, expect, it } from 'vite-plus/test'

import { barLoadingLineOf } from './bar-loading-line.ts'

describe('barLoadingLineOf', () => {
  // The words of WatchLifts' watch (`workouts-text.test.ts`), in full.
  it.each([
    ['a whole weight a side', '[lb_av]', 135, '45 a side'],
    ['a half a side', '[lb_av]', 50, '2.5 a side'],
    ['a quarter and a whole a side', '[lb_av]', 47.5, '1.25 a side'],
    ['a quarter a side', '[lb_av]', 45.5, '0.25 a side'],
    ['three quarters a side, in kilograms', 'kg', 61.5, '20.75 a side'],
    ['the bare bar', '[lb_av]', 45, 'empty bar'],
    ['a load lighter than the bar', '[lb_av]', 40, 'less than the bar'],
    ['no load at all', '[lb_av]', 0, 'less than the bar'],
    [
      'a load that drifted, as the load beside it is written',
      '[lb_av]',
      47.300000000000004,
      '1.15 a side',
    ],
  ] as const)('should word %s', (_case, unit, load, line) => {
    expect(
      barLoadingLineOf(
        made(
          BarLoading.make({
            bar: BarLoading.COMMON_BAR[unit],
            load: made(Load.make({ value: load, unit })),
          })
        )
      )
    ).toBe(line)
  })
})
