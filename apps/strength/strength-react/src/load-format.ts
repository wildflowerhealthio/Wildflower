import { Load } from '@wildflowerhealthio/strength-core'

/** Up to two decimals — enough for 1.25 lb micro-plates — and no trailing zeros. */
const amountFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

/** How a person reads each UCUM code a load is in. */
const DISPLAY_UNIT_OF: { readonly [Unit in Load.Unit]: string } = { '[lb_av]': 'lb', kg: 'kg' }

/** A unit as a person reads it, e.g. `"lb"` for `[lb_av]`. */
const formatUnit = (unit: Load.Unit): string => DISPLAY_UNIT_OF[unit]

/** A load's amount without its unit, e.g. `"47.5"`, for a scale whose unit is named once. */
const formatLoadAmount = (amount: number): string => amountFormat.format(amount)

/** A load as a person reads it, e.g. `"47.5 lb"`. */
const formatLoad = (load: Load.Type): string =>
  `${amountFormat.format(Load.valueOf(load))} ${formatUnit(Load.unitOf(load))}`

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

/** Reps per set as a compact run, e.g. `"5/5/5/4/3"`. */
const formatSetReps = (setReps: readonly number[]): string => setReps.join('/')

export { formatLoad, formatLoadAmount, formatLoadChange, formatSetReps, formatUnit }
