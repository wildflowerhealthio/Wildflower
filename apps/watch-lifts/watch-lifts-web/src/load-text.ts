import type { Session } from '@wildflowerhealthio/watch-lifts-core-js'

/** Up to two decimals — enough for 1.25 lb micro-plates — and no trailing zeros. */
const amountFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

/** How a person reads each UCUM code a load is in, after an amount. */
const UNIT_SYMBOL: Readonly<Record<Session.LoadUnit, string>> = { '[lb_av]': 'lb', kg: 'kg' }

/** Each unit by name, as in "loads in pounds". */
const UNIT_NAME: Readonly<Record<Session.LoadUnit, string>> = {
  '[lb_av]': 'pounds',
  kg: 'kilograms',
}

/** A load as a person reads it, e.g. `47.5 lb`. */
const loadTextOf = ({ value, unit }: Session.LoadWithUnit): string =>
  `${amountFormat.format(value)} ${UNIT_SYMBOL[unit]}`

export { loadTextOf, UNIT_NAME }
