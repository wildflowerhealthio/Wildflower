import { BarLoading, Load } from '@wildflowerhealthio/strength-core'
import { made } from '@wildflowerhealthio/strength-core/test-helpers'
import { describe, expect, it } from 'vite-plus/test'

import { barLoadingLineOf } from './bar-loading-line.ts'

describe('barLoadingLineOf', () => {
  // The cases and words of WatchLifts' watch (`workouts-text.test.ts`), "×" for its "x".
  it.each([
    ['one plate', '[lb_av]', 135, '45 a side'],
    ['plates of different weights', '[lb_av]', 145, '45+5 a side'],
    ['more than one of a weight', '[lb_av]', 290, '2×45+25+5+2.5 a side'],
    ['fractional kilogram plates', 'kg', 97.5, '25+10+2.5+1.25 a side'],
    ['the bare bar', '[lb_av]', 45, 'empty bar'],
    ['a load lighter than the bar', '[lb_av]', 40, 'less than the bar'],
    ['a remainder', '[lb_av]', 147.5, '45+5 a side, 1.25 short'],
    ['a remainder with no plates', '[lb_av]', 47.5, 'empty bar, 1.25 short'],
    ['a remainder too small to show', '[lb_av]', 135.004, '45 a side'],
  ] as const)('should word %s', (_case, unit, load, line) => {
    expect(
      barLoadingLineOf(
        made(
          BarLoading.make({
            availablePlates: BarLoading.AvailablePlates.COMMON[unit],
            bar: BarLoading.COMMON_BAR[unit],
            load: made(Load.make({ value: load, unit })),
          })
        )
      )
    ).toBe(line)
  })
})
