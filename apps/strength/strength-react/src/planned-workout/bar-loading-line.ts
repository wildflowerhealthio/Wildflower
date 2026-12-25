import type { BarLoading } from '@wildflowerhealthio/strength-core'
import { Array as Arr, Match } from 'effect'

import { formatLoadAmount } from '../load-format.ts'

/** One side's plates, heaviest first, with how many of a weight there are when more than one: `"2×45+25"`. */
const platesTextOf = (plates: Arr.NonEmptyReadonlyArray<number>): string =>
  Arr.group(plates)
    .map((platesOfWeight) => {
      const weight = formatLoadAmount(Arr.headNonEmpty(platesOfWeight))
      return platesOfWeight.length > 1 ? `${platesOfWeight.length}×${weight}` : weight
    })
    .join('+')

/**
 * How a bar is loaded, in the words WatchLifts' watch has for it
 * (`workouts-text.c`), "×" for its "x": `"2×45+25+5 a side"`, `"empty bar"`,
 * `"less than the bar"`, and after either of the first two what each side
 * still lacks, `"25 a side, 1.25 short"`.
 */
const barLoadingLineOf = (barLoading: BarLoading.Type): string =>
  Match.valueTags(barLoading, {
    LoadBelowBar: () => 'less than the bar',
    BarOnly: () => 'empty bar',
    PlatesPerSide: ({ plates, remainder }) => {
      const onTheBar = Arr.isNonEmptyReadonlyArray(plates)
        ? `${platesTextOf(plates)} a side`
        : 'empty bar'
      const lacking = formatLoadAmount(remainder)
      // A remainder too small to show is a load shown as one the plates make.
      return lacking === '0' ? onTheBar : `${onTheBar}, ${lacking} short`
    },
  })

export { barLoadingLineOf }
