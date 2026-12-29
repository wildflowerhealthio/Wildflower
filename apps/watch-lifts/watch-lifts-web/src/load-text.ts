import { Load } from '@wildflowerhealthio/strength-core'
import type { Session } from '@wildflowerhealthio/watch-lifts-core-js'

/** Up to two decimals — enough for 1.25 lb micro-plates — and no trailing zeros. */
const amountFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

/** Each unit by name, as in "loads in pounds". */
const UNIT_NAME: Readonly<Record<Session.LoadUnit, string>> = {
  '[lb_av]': 'pounds',
  kg: 'kilograms',
}

/** A load as a person reads it, e.g. `47.5 lb`. */
const loadTextOf = ({ value, unit }: Session.LoadWithUnit): string =>
  `${amountFormat.format(value)} ${Load.DISPLAY_UNIT_OF[unit]}`

export { loadTextOf, UNIT_NAME }
