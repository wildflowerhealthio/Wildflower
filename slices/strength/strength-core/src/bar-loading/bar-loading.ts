import { BigDecimal, Data, Either, Match, type ParseResult, pipe, Schema } from 'effect'

import { loadInUnitSchema } from '../internal/load-in-unit-schema.ts'
import * as Load from '../load/load.ts'

/**
 * How a bar is loaded to reach a load: one of three cases.
 *
 * - `LoadBelowBar` — the load is lighter than the empty bar.
 * - `BarOnly` — the load is the empty bar.
 * - `WeightPerSide` — the `weight` to put on each side.
 */
type BarLoading = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  readonly LoadBelowBar: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  readonly BarOnly: Record<never, never>
  readonly WeightPerSide: {
    /** Half of what the load is over the bar, in the load's unit, `> 0`. */
    readonly weight: number
  }
}>

const { BarOnly, LoadBelowBar, WeightPerSide } = Data.taggedEnum<BarLoading>()

/** A load's value as an exact decimal, so halving it never drifts. */
const decimalOf = (value: number): BigDecimal.BigDecimal => BigDecimal.unsafeFromNumber(value)

/** The sides of a bar, which share the load over the bar evenly. */
const TWO = BigDecimal.fromBigInt(2n)

/**
 * How `bar` is loaded to reach `load`, the total on the bar including the
 * bar.
 *
 * @returns The loading; or a `ParseError` naming `load` when it is in
 *   another unit than the bar, which this package never converts
 *
 * @remarks
 * The arithmetic is on exact decimals, each value as it is written (`0.1`,
 * not the binary fraction nearest it), so it adds no drift of its own: 20.6
 * kg on a 20 kg bar is 0.3 a side. The weight a side comes back as the
 * number nearest it.
 */
const make = ({
  bar,
  load,
}: {
  readonly bar: Load.Type
  readonly load: Load.Type
}): Either.Either<BarLoading, ParseResult.ParseError> =>
  pipe(
    Schema.validateEither(
      Schema.Struct({
        load: loadInUnitSchema({ unit: Load.unitOf(bar), unitOfWhat: 'the unit of the bar' }),
      }),
      { errors: 'all' }
    )({ load }),
    Either.map(({ load: loadInUnit }) => {
      const overBar = BigDecimal.subtract(
        decimalOf(Load.valueOf(loadInUnit)),
        decimalOf(Load.valueOf(bar))
      )
      return Match.value(BigDecimal.sign(overBar)).pipe(
        Match.when(-1, () => LoadBelowBar()),
        Match.when(0, () => BarOnly()),
        Match.when(1, () =>
          WeightPerSide({
            weight: BigDecimal.unsafeToNumber(BigDecimal.unsafeDivide(overBar, TWO)),
          })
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
