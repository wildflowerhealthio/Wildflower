import type { BarLoading } from '@wildflowerhealthio/strength-core'
import { Match } from 'effect'

import { formatLoadAmount } from '../load-format.ts'

/**
 * How a bar is loaded, in the words WatchLifts' watch has for it
 * (`workouts-text.c`): `"52.5 a side"`, `"empty bar"` and `"less than the
 * bar"`. The weight a side is written as the load beside it is:
 * `"1.25 a side"`.
 */
const barLoadingLineOf = (barLoading: BarLoading.Type): string =>
  Match.valueTags(barLoading, {
    LoadBelowBar: () => 'less than the bar',
    BarOnly: () => 'empty bar',
    WeightPerSide: ({ weight }) => `${formatLoadAmount(weight)} a side`,
  })

export { barLoadingLineOf }
