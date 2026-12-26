import { Array as Arr, DateTime, Duration, Option } from 'effect'

import type * as ExerciseSetObservation from '../exercise-set-observation/exercise-set-observation.ts'

/**
 * A lifter's heart rate at even steps of time, as a watch measures it: the
 * first sample at `start`, and one every `period` after it.
 */
interface HeartRateTrace {
  readonly start: DateTime.Utc
  /** The time from one sample to the next, over 0. */
  readonly period: Duration.Duration
  /** Beats per minute; `None` where there was no reading, as when the other lifter had the watch on. */
  readonly samples: readonly Option.Option<number>[]
}

/** One heart rate reading. */
interface HeartRateReading {
  readonly at: DateTime.Utc
  readonly beatsPerMinute: number
}

/** When the sample at `index` was taken. */
const sampledAt = ({ start, period }: HeartRateTrace, index: number): DateTime.Utc =>
  DateTime.addDuration(start, Duration.times(period, index))

/** The samples that are readings, in order. */
const readingsOf = (trace: HeartRateTrace): readonly HeartRateReading[] =>
  trace.samples.flatMap((sample, index) =>
    Option.toArray(
      Option.map(sample, (beatsPerMinute) => ({ at: sampledAt(trace, index), beatsPerMinute }))
    )
  )

/**
 * The part of `trace` sampled within `span`, its end left out, so that spans
 * one after another share no sample.
 *
 * @returns `None` when there is no reading within `span`, or no time between
 *   samples. A sample that is no number of beats is one with no reading: a
 *   heart rate that makes no sense never costs the workout it was measured in
 */
const within = (
  trace: HeartRateTrace,
  span: ExerciseSetObservation.Span
): Option.Option<HeartRateTrace> => {
  if (!(Duration.toMillis(trace.period) > 0)) return Option.none()
  const isWithin = (at: DateTime.Utc): boolean =>
    DateTime.greaterThanOrEqualTo(at, span.start) && DateTime.lessThan(at, span.end)
  const placedSamples = trace.samples
    .map((sample, index) => ({
      sample: Option.filter(sample, (beats) => Number.isFinite(beats) && beats > 0),
      at: sampledAt(trace, index),
    }))
    .filter(({ at }) => isWithin(at))
  return Option.filterMap(Arr.head(placedSamples), ({ at }) =>
    placedSamples.some(({ sample }) => Option.isSome(sample))
      ? Option.some({
          start: at,
          period: trace.period,
          samples: placedSamples.map(({ sample }) => sample),
        })
      : Option.none()
  )
}

export { readingsOf, sampledAt, within }
export type { HeartRateReading as Reading, HeartRateTrace as Type }
