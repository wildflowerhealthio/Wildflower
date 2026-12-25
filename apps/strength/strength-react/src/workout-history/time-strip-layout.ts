import { PerformedWorkout } from '@wildflowerhealthio/strength-core'
import { Array as Arr, DateTime, Duration, Option, pipe } from 'effect'

/** One scale for every workout, so a long rest looks long in each: 12px a minute. */
const PX_PER_SECOND = 12 / 60

/** A longer time between two sets is drawn this long. */
const LONGEST_DRAWN_GAP_SECONDS = 6 * 60

/** The least from the end of one mark to the start of the next, so two sets' reps never touch. */
const LEAST_GAP = 9

/** From a set that isn't timed to the one beside it, before the first timed set and after the last. */
const UNTIMED_STEP = 18

/** The narrowest block: a set a few seconds long can still be seen. */
const LEAST_BLOCK_WIDTH = 3

/** Room at each end for half a set's reps, which are centred on its mark. */
const INSET = 4

/** A timed set's block on the line of time, in px from the left. */
interface Block {
  readonly left: number
  readonly width: number
}

/** Where one set sits. */
interface PlacedSet {
  readonly performedSet: PerformedWorkout.PerformedSet
  readonly centre: number
  /** `None` when the set isn't timed: its place says only the order. */
  readonly block: Option.Option<Block>
}

/** A rest drawn shorter than it was, to be written in its gap. */
interface CutRest {
  readonly rest: Duration.Duration
  readonly centre: number
}

/** A lift's sets along a line of time, in px at {@link PX_PER_SECOND}. */
interface TimeStripLayout {
  readonly width: number
  readonly placedSets: readonly PlacedSet[]
  readonly cutRests: readonly CutRest[]
}

/** The sets placed so far, and what the next timed one is placed from. */
interface Placing {
  readonly placedSets: readonly PlacedSet[]
  readonly cutRests: readonly CutRest[]
  /** The last timed set's end, on the clock and on the line. */
  readonly lastTimed: Option.Option<{ readonly end: DateTime.Utc; readonly right: number }>
  /** Sets that aren't timed, waiting for the next timed one to be placed before. */
  readonly untimedSets: readonly PerformedWorkout.PerformedSet[]
}

/** `untimedSets` placed by `centreOf` their index. */
const placedUntimed = (
  untimedSets: readonly PerformedWorkout.PerformedSet[],
  centreOf: (index: number) => number
): readonly PlacedSet[] =>
  untimedSets.map((performedSet, index) => ({
    performedSet,
    centre: centreOf(index),
    block: Option.none(),
  }))

/** A timed set placed after those of `placing`, with the untimed ones waiting between. */
const withTimedSet = (
  { placedSets, cutRests, lastTimed, untimedSets }: Placing,
  performedSet: PerformedWorkout.PerformedSet,
  timing: PerformedWorkout.SetTiming
): Placing => {
  const { start, end } = timing.span
  const { left, untimedCentreOf, cutRest } = Option.match(lastTimed, {
    onNone: () => ({
      left: INSET + untimedSets.length * UNTIMED_STEP,
      untimedCentreOf: (index: number) => INSET + index * UNTIMED_STEP,
      cutRest: Option.none<CutRest>(),
    }),
    onSome: ({ end: lastEnd, right }) => {
      // Negative when two spans overlap, as another app may write them.
      const gapSeconds = (DateTime.toEpochMillis(start) - DateTime.toEpochMillis(lastEnd)) / 1000
      const gapWidth = Math.max(
        Math.min(gapSeconds, LONGEST_DRAWN_GAP_SECONDS) * PX_PER_SECOND,
        (untimedSets.length + 1) * LEAST_GAP
      )
      return {
        left: right + gapWidth,
        untimedCentreOf: (index: number) =>
          right + (gapWidth * (index + 1)) / (untimedSets.length + 1),
        cutRest: pipe(
          PerformedWorkout.restInLiftBefore(performedSet),
          Option.filter((rest) => Duration.toSeconds(rest) > LONGEST_DRAWN_GAP_SECONDS),
          Option.map((rest) => ({ rest, centre: right + gapWidth / 2 }))
        ),
      }
    },
  })
  const width = Math.max(
    Duration.toSeconds(PerformedWorkout.tookOf(timing)) * PX_PER_SECOND,
    LEAST_BLOCK_WIDTH
  )
  return {
    placedSets: [
      ...placedSets,
      ...placedUntimed(untimedSets, untimedCentreOf),
      { performedSet, centre: left + width / 2, block: Option.some({ left, width }) },
    ],
    cutRests: [...cutRests, ...Arr.fromOption(cutRest)],
    lastTimed: Option.some({ end, right: left + width }),
    untimedSets: [],
  }
}

/**
 * Places a lift's sets along a line of time: each timed set a block as wide
 * as it took, the gaps between them the time between. Sets that aren't timed
 * sit evenly between the timed ones around them, or a step out before the
 * first and after the last, where only their order is known.
 */
const timeStripLayoutOf = (
  performedSets: readonly PerformedWorkout.PerformedSet[]
): TimeStripLayout => {
  const { placedSets, cutRests, lastTimed, untimedSets } = performedSets.reduce<Placing>(
    (placing, performedSet) =>
      Option.match(performedSet.timing, {
        onNone: () => ({ ...placing, untimedSets: [...placing.untimedSets, performedSet] }),
        onSome: (timing) => withTimedSet(placing, performedSet, timing),
      }),
    { placedSets: [], cutRests: [], lastTimed: Option.none(), untimedSets: [] }
  )
  const right = Option.match(lastTimed, { onNone: () => 0, onSome: (last) => last.right })
  return {
    width: right + untimedSets.length * UNTIMED_STEP + INSET,
    placedSets: [
      ...placedSets,
      ...placedUntimed(untimedSets, (index) => right + (index + 1) * UNTIMED_STEP),
    ],
    cutRests,
  }
}

export { timeStripLayoutOf }
export type { Block, CutRest, PlacedSet, TimeStripLayout }
