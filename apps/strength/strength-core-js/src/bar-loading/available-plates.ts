import { Array as Arr, type Brand, Either, type ParseResult, Order, Schema } from 'effect'

import * as Load from '../load/load.ts'

/** One weight of plate on hand: its weight and how many pairs of it there are. */
const PlatePairsSchema = Schema.Struct({
  /** One plate's weight, in the plates' unit: finite and `> 0`. */
  weight: Schema.Finite.pipe(Schema.positive()),
  /** How many pairs of this plate there are, one plate for each side of the bar. */
  pairs: Schema.Int.pipe(Schema.nonNegative()),
})

/**
 * The plates on hand to load a bar with: one unit, and per plate weight how
 * many pairs of it there are, heaviest first.
 */
interface AvailablePlates extends Brand.Brand<'AvailablePlates'> {
  /** The UCUM code every plate weight is in. */
  readonly unit: Load.Unit
  /** Each plate weight once, heaviest first. */
  readonly plates: readonly (typeof PlatePairsSchema.Type)[]
}

/** The plates on hand as {@link make} takes them: in any order. */
interface AvailablePlatesInput {
  readonly unit: Load.Unit
  readonly plates: readonly { readonly weight: number; readonly pairs: number }[]
}

/**
 * Checks {@link AvailablePlates}: a plate weight in range, a whole number of
 * pairs, and each weight once, heaviest first.
 */
const AvailablePlatesSchema: Schema.Schema<AvailablePlates, AvailablePlatesInput> = Schema.Struct({
  unit: Load.UnitSchema,
  plates: Schema.Array(PlatePairsSchema).pipe(
    Schema.filter(
      (plates) =>
        plates.every(
          (platePairs, index) => index === 0 || platePairs.weight < plates[index - 1].weight
        ),
      { message: () => 'expected each plate weight once' }
    )
  ),
}).pipe(Schema.brand('AvailablePlates'))

/** Heaviest plate first. */
const byWeightDescending = Order.reverse(
  Order.mapInput(Order.number, (platePairs: typeof PlatePairsSchema.Type) => platePairs.weight)
)

/**
 * The plates on hand, in `unit`, given in any order.
 *
 * @returns The plates, heaviest first; or a `ParseError` naming each plate
 *   whose weight is not finite and positive or whose pairs are not a whole
 *   number `≥ 0`, and a weight given twice
 */
const make = (
  availablePlates: AvailablePlatesInput
): Either.Either<AvailablePlates, ParseResult.ParseError> =>
  Schema.validateEither(AvailablePlatesSchema, { errors: 'all' })({
    unit: availablePlates.unit,
    plates: Arr.sort(availablePlates.plates, byWeightDescending),
  })

/** Ten pairs of each weight: more than one bar's worth for anyone this app is for. */
const PAIRS_OF_EACH = 10

// `Either.getOrThrow` here unwraps a make over fixed literals the tests prove
// it accepts, so it can only fire if the constant itself is broken — a
// defect, not an input error.

/** `weights` in `unit`, {@link PAIRS_OF_EACH} pairs of each. */
const plentyOf = (unit: Load.Unit, weights: readonly number[]): AvailablePlates =>
  Either.getOrThrow(
    make({ unit, plates: weights.map((weight) => ({ weight, pairs: PAIRS_OF_EACH })) })
  )

/**
 * The plates a gym commonly has, plenty of pairs of each: in pounds 45, 35,
 * 25, 10, 5 and 2.5; in kilograms 25, 20, 15, 10, 5, 2.5 and 1.25.
 */
const COMMON: { readonly [U in Load.Unit]: AvailablePlates } = {
  '[lb_av]': plentyOf('[lb_av]', [45, 35, 25, 10, 5, 2.5]),
  kg: plentyOf('kg', [25, 20, 15, 10, 5, 2.5, 1.25]),
}

export { AvailablePlatesSchema as Schema, COMMON, make }
export type { AvailablePlates as Type }
