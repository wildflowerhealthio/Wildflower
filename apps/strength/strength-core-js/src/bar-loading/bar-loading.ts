import {
  Array as Arr,
  BigDecimal,
  Data,
  Either,
  Match,
  type ParseResult,
  pipe,
  Schema,
} from 'effect'

import { loadInUnitSchema } from '../internal/load-in-unit-schema.ts'
import * as Load from '../load/load.ts'
import type * as AvailablePlates from './available-plates.ts'

/**
 * How a bar is loaded to reach a load: one of three cases.
 *
 * - `LoadBelowBar` — the load is lighter than the empty bar.
 * - `BarOnly` — the load is the empty bar.
 * - `PlatesPerSide` — the `plates` to put on each side, heaviest first, and
 *   the `remainder` per side they cannot make (`0` when they make the load
 *   exactly), both in the load's unit. There may be no plates, when the load
 *   is above the bar by less than the lightest pair.
 */
type BarLoading = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  readonly LoadBelowBar: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  readonly BarOnly: Record<never, never>
  readonly PlatesPerSide: {
    /** The plate weights for one side, heaviest first. */
    readonly plates: readonly number[]
    /** What one side still lacks once `plates` are on, `≥ 0`. */
    readonly remainder: number
  }
}>

const { BarOnly, LoadBelowBar, PlatesPerSide } = Data.taggedEnum<BarLoading>()

/** A load's value as an exact decimal, so sums of plate weights never drift. */
const decimalOf = (value: number): BigDecimal.BigDecimal => BigDecimal.unsafeFromNumber(value)

/** The sides of a bar, which share the load over the bar evenly. */
const TWO = BigDecimal.fromBigInt(2n)

/**
 * Greedily fills `perSide` from `availablePlates`, heaviest first: as many
 * pairs of each weight as fit and are on hand.
 */
const platesPerSideOf = ({
  availablePlates,
  perSide,
}: {
  readonly availablePlates: AvailablePlates.Type
  readonly perSide: BigDecimal.BigDecimal
}): BarLoading => {
  const [remainder, platesByWeight] = Arr.mapAccum(
    availablePlates.plates,
    perSide,
    (unfilled, { weight, pairs }) => {
      const plateWeight = decimalOf(weight)
      const count = Math.min(
        pairs,
        BigDecimal.unsafeToNumber(BigDecimal.floor(BigDecimal.unsafeDivide(unfilled, plateWeight)))
      )
      return [
        BigDecimal.subtract(unfilled, BigDecimal.multiply(plateWeight, decimalOf(count))),
        Array.from({ length: count }, () => weight),
      ]
    }
  )
  return PlatesPerSide({
    plates: Arr.flatten(platesByWeight),
    remainder: BigDecimal.unsafeToNumber(remainder),
  })
}

/**
 * How to load `bar` with `availablePlates` to reach `load`, the total on the
 * bar including the bar.
 *
 * @returns The loading; or a `ParseError` naming `bar` or `load` when it is
 *   in another unit than the plates, which this package never converts
 *
 * @remarks
 * Greedy, heaviest plate first, which is how a lifter loads a bar. When the
 * lightest plate divides every other, as in each {@link AvailablePlates.COMMON}
 * set, and there are enough pairs, it reaches the load whenever any choice of
 * plates can, and otherwise leaves less than the lightest plate per side. It
 * is not always optimal, which is accepted: it can use more plates than
 * needed (60 lb per side is 45 + 10 + 5, where 35 + 25 is two plates); with
 * plates the lightest does not divide it can miss a load another choice
 * makes (pairs of 25 and 20 give 25 for 40 per side, where 20 + 20 is
 * exact); and so it can when pairs run short (one pair of 25 and two of 20).
 * This function's own arithmetic is on exact decimals, each value as it is
 * written (`0.1`, not the binary fraction nearest it), so it adds no drift of
 * its own; a load that arrives already drifted is taken as it is, and the
 * remainder comes back as the number nearest it.
 */
const make = ({
  availablePlates,
  bar,
  load,
}: {
  readonly availablePlates: AvailablePlates.Type
  readonly bar: Load.Type
  readonly load: Load.Type
}): Either.Either<BarLoading, ParseResult.ParseError> =>
  pipe(
    Schema.validateEither(
      Schema.Struct({
        bar: loadInUnitSchema({ unit: availablePlates.unit, unitOfWhat: 'the unit of the plates' }),
        load: loadInUnitSchema({
          unit: availablePlates.unit,
          unitOfWhat: 'the unit of the plates',
        }),
      }),
      { errors: 'all' }
    )({ bar, load }),
    Either.map(({ bar: barInUnit, load: loadInUnit }) => {
      const overBar = BigDecimal.subtract(
        decimalOf(Load.valueOf(loadInUnit)),
        decimalOf(Load.valueOf(barInUnit))
      )
      return Match.value(BigDecimal.sign(overBar)).pipe(
        Match.when(-1, () => LoadBelowBar()),
        Match.when(0, () => BarOnly()),
        Match.when(1, () =>
          platesPerSideOf({ availablePlates, perSide: BigDecimal.unsafeDivide(overBar, TWO) })
        ),
        Match.exhaustive
      )
    })
  )

/** A load in pounds or kilograms, for a constant the tests prove valid. */
const constantLoad = (value: number, unit: Load.Unit): Load.Type =>
  Either.getOrThrow(Load.make({ value, unit }))

/** The common barbell in each unit: the 45 lb bar and the 20 kg bar. */
const COMMON_BAR: { readonly [U in Load.Unit]: Load.Type } = {
  '[lb_av]': constantLoad(45, '[lb_av]'),
  kg: constantLoad(20, 'kg'),
}

export { COMMON_BAR, make }
export type { BarLoading as Type }
export * as AvailablePlates from './available-plates.ts'
