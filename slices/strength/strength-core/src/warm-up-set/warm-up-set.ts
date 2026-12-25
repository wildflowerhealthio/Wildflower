import { Array as Arr, BigDecimal, Either, type ParseResult, pipe, Schema } from 'effect'

import { loadInUnitSchema } from '../internal/load-in-unit-schema.ts'
import * as Load from '../load/load.ts'

/** One warm-up set: a load and the reps to do at it. */
interface WarmUpSet {
  /** In the work load's unit. */
  readonly load: Load.Type
  readonly reps: number
}

/** How many sets of five the warm-up starts with on the empty bar. */
const EMPTY_BAR_SETS = 2

/** The reps of each set on the empty bar. */
const EMPTY_BAR_REPS = 5

/**
 * The sets between the empty bar and the work load: how far of the way from
 * the one to the other each is, and its reps, fewer as the load nears the
 * work load.
 */
const RAMP_SETS = [
  { fractionOfTheWay: BigDecimal.unsafeFromString('0.4'), reps: 5 },
  { fractionOfTheWay: BigDecimal.unsafeFromString('0.6'), reps: 3 },
  { fractionOfTheWay: BigDecimal.unsafeFromString('0.8'), reps: 2 },
] as const

/** `value` rounded down to a multiple of `step`, exactly. */
const roundDownToStep = ({
  step,
  value,
}: {
  readonly step: BigDecimal.BigDecimal
  readonly value: BigDecimal.BigDecimal
}): BigDecimal.BigDecimal =>
  BigDecimal.multiply(BigDecimal.floor(BigDecimal.unsafeDivide(value, step)), step)

/**
 * The ramp's loads and reps: each of {@link RAMP_SETS} rounded down to a
 * multiple of `loadStep`, keeping only those above the bar and above the set
 * before.
 */
const rampOf = ({
  bar,
  loadStep,
  workLoad,
}: {
  readonly bar: BigDecimal.BigDecimal
  readonly loadStep: BigDecimal.BigDecimal
  readonly workLoad: BigDecimal.BigDecimal
}): readonly { readonly load: number; readonly reps: number }[] =>
  pipe(
    RAMP_SETS,
    Arr.map(({ fractionOfTheWay, reps }) => ({
      load: roundDownToStep({
        step: loadStep,
        value: BigDecimal.sum(
          bar,
          BigDecimal.multiply(fractionOfTheWay, BigDecimal.subtract(workLoad, bar))
        ),
      }),
      reps,
    })),
    Arr.filter(({ load }) => BigDecimal.greaterThan(load, bar)),
    Arr.dedupeAdjacentWith((earlier, later) => BigDecimal.equals(earlier.load, later.load)),
    Arr.map(({ load, reps }) => ({ load: BigDecimal.unsafeToNumber(load), reps }))
  )

/**
 * The warm-up sets before `workLoad`, lightest first: this app's scheme.
 *
 * @param warmUp - The work load; the empty bar, in its unit; and the load
 *   step, the smallest change the plates can make (a progression rule's
 *   `loadStep`), `> 0`
 * @returns The sets; or a `ParseError` naming `bar` when it is in another
 *   unit than the work load, or `loadStep` when it is not finite and
 *   positive
 *
 * @remarks
 * StrongLifts says to warm up with two sets of five on the empty bar, then
 * gradually heavier sets of five up to the work load, and its app's jumps are
 * unpublished, so these are this app's, not StrongLifts': two sets of five
 * on the empty bar, then sets of 5, 3 and 2 at 40%, 60% and 80% of the way
 * from the bar to the work load, each rounded down to a multiple of the load
 * step. A ramp set that rounds onto the bar or onto the set before is
 * dropped, and when none is left, the work load is close enough to the bar
 * that there is no warm-up at all, as there is none when the work is on the
 * empty bar. Every set is lighter than the work load.
 *
 * Warm-ups are shown, never recorded: they are not written as
 * `ExerciseSetObservation`s, because an attempt is judged on the first sets
 * logged against its `ExerciseRequest`, and a warm-up among them would be
 * judged as a work set. A lift that starts from plates on the floor, such as
 * the deadlift, warms up from the floor rather than the empty bar, which this
 * scheme does not cover.
 */
const before = (warmUp: {
  readonly bar: Load.Type
  readonly loadStep: number
  readonly workLoad: Load.Type
}): Either.Either<readonly WarmUpSet[], ParseResult.ParseError> =>
  pipe(
    Schema.validateEither(
      Schema.Struct({
        bar: loadInUnitSchema({
          unit: Load.unitOf(warmUp.workLoad),
          unitOfWhat: 'the unit of the work load',
        }),
        loadStep: Schema.Finite.pipe(Schema.positive()),
      }),
      { errors: 'all' }
    )({ bar: warmUp.bar, loadStep: warmUp.loadStep }),
    Either.map(({ bar, loadStep }) =>
      rampOf({
        bar: BigDecimal.unsafeFromNumber(Load.valueOf(bar)),
        loadStep: BigDecimal.unsafeFromNumber(loadStep),
        workLoad: BigDecimal.unsafeFromNumber(Load.valueOf(warmUp.workLoad)),
      })
    ),
    Either.map((ramp) =>
      Arr.isEmptyReadonlyArray(ramp)
        ? []
        : [
            ...Arr.replicate(
              { load: Load.valueOf(warmUp.bar), reps: EMPTY_BAR_REPS },
              EMPTY_BAR_SETS
            ),
            ...ramp,
          ]
    ),
    Either.flatMap((sets) =>
      Either.all(
        sets.map(({ load, reps }) =>
          Either.map(Load.withValue(warmUp.workLoad, load), (loadInUnit) => ({
            load: loadInUnit,
            reps,
          }))
        )
      )
    )
  )

export { before }
export type { WarmUpSet as Type }
