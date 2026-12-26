import { Duration } from 'effect'

/** The seconds between ticks a clock is read at, none over 3 times the one before ({@link ticksUpTo}). */
const CLOCK_STEPS_SECONDS: readonly number[] = [
  1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600,
]

/**
 * Where an axis of the time since zero is ticked, up to `longest`: from zero,
 * at the finest step a clock is read at that gives at most `maxTicks`.
 *
 * @param maxTicks - At least 3, which always leaves a second tick to read the
 *   scale by once `longest` is a second or more
 * @returns Past the coarsest step, whole numbers of hours apart
 */
const ticksUpTo = (longest: Duration.Duration, maxTicks: number): readonly Duration.Duration[] => {
  const seconds = Duration.toSeconds(longest)
  const fits = (step: number): boolean => Math.floor(seconds / step) + 1 <= maxTicks
  const hours = Math.max(1, Math.ceil(seconds / 3600 / (maxTicks - 1)))
  const step = CLOCK_STEPS_SECONDS.find(fits) ?? hours * 3600
  return Array.from({ length: Math.floor(seconds / step) + 1 }, (_, index) =>
    Duration.seconds(index * step)
  )
}

/** A time since zero as a clock reads it, to the second: `"0:45"`, `"3:05"` or `"1:02:00"`. */
const format = (elapsed: Duration.Duration): string => {
  const wholeSeconds = Math.round(Duration.toSeconds(elapsed))
  const hours = Math.floor(wholeSeconds / 3600)
  const minutes = Math.floor((wholeSeconds % 3600) / 60)
  const seconds = String(wholeSeconds % 60).padStart(2, '0')
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`
}

export { format, ticksUpTo }
