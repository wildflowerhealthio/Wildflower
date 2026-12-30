import { Load } from '@wildflowerhealthio/strength-core'
import type { Array as Arr } from 'effect'

/** Up to two decimals — enough for 1.25 lb micro-plates — and no trailing zeros. */
const amountFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

/** A unit as a person reads it, e.g. `"lb"` for `[lb_av]`. */
const formatUnit = (unit: Load.Unit): string => Load.DISPLAY_UNIT_OF[unit]

/** A load's amount without its unit, e.g. `"47.5"`, for a scale whose unit is named once. */
const formatLoadAmount = (amount: number): string => amountFormat.format(amount)

/** A load as a person reads it, e.g. `"47.5 lb"`. */
const formatLoad = (load: Load.Type): string =>
  `${formatLoadAmount(Load.valueOf(load))} ${formatUnit(Load.unitOf(load))}`

/** Up to two decimals with a sign on any change, e.g. `"+5"`, `"-10"`, `"0"`. */
const changeFormat = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 2,
  signDisplay: 'exceptZero',
})

/** A change of load as a person reads it, e.g. `"+90 lb"`, `"-10 kg"` or `"0 lb"`. */
const formatLoadChange = ({
  amount,
  unit,
}: {
  readonly amount: number
  readonly unit: Load.Unit
}): string => `${changeFormat.format(amount)} ${formatUnit(unit)}`

const listFormat = new Intl.ListFormat('en-US', { type: 'conjunction' })

/** Which sets were not clean, by number from 1, e.g. `"set 4 not clean"` or `"sets 2 and 4 not clean"`. */
const notCleanSetsInWords = (notCleanSetNumbers: Arr.NonEmptyReadonlyArray<number>): string =>
  `${notCleanSetNumbers.length === 1 ? 'set' : 'sets'} ${listFormat.format(notCleanSetNumbers.map(String))} not clean`

/** Reps per set as a compact run, e.g. `"5/5/5/4/3"`; the sets not clean are said beside it ({@link notCleanSetsInWords}). */
const formatSetReps = (setReps: readonly number[]): string => setReps.join('/')

export {
  formatLoad,
  formatLoadAmount,
  formatLoadChange,
  formatSetReps,
  formatUnit,
  notCleanSetsInWords,
}
