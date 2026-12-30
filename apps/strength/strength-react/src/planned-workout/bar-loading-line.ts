import type { BarLoading } from '@wildflowerhealthio/strength-core'
import { BigDecimal, Match } from 'effect'

/**
 * How a bar is loaded, in the words WatchLifts' watch has for it
 * (`workouts-text.c`): `"52.5 a side"`, `"empty bar"` and `"less than the
 * bar"`. The weight a side is written in full, never rounded:
 * `"1.25 a side"`.
 */
const barLoadingLineOf = (barLoading: BarLoading.Type): string =>
  Match.valueTags(barLoading, {
    LoadBelowBar: () => 'less than the bar',
    BarOnly: () => 'empty bar',
    WeightPerSide: ({ weight }) =>
      `${BigDecimal.format(BigDecimal.unsafeFromNumber(weight))} a side`,
  })

export { barLoadingLineOf }
