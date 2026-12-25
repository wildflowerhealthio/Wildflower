import { Duration } from 'effect'

/** A rest in seconds, to the nearest five: nobody rests to the second. */
const roundedRestSecondsOf = (rest: Duration.Duration): number =>
  Math.round(Duration.toSeconds(rest) / 5) * 5

const wholeSecondsOf = (took: Duration.Duration): number => Math.round(Duration.toSeconds(took))

const minutesFormat = new Intl.NumberFormat('en-US', {
  style: 'unit',
  unit: 'minute',
  unitDisplay: 'long',
})
const secondsFormat = new Intl.NumberFormat('en-US', {
  style: 'unit',
  unit: 'second',
  unitDisplay: 'long',
})

/** Whole seconds as they are said, e.g. `"2 minutes 30 seconds"`, `"1 minute"` or `"0 seconds"`. */
const secondsInWords = (wholeSeconds: number): string => {
  const minutes = Math.floor(wholeSeconds / 60)
  const seconds = wholeSeconds % 60
  return [
    ...(minutes > 0 ? [minutesFormat.format(minutes)] : []),
    ...(seconds > 0 || minutes === 0 ? [secondsFormat.format(seconds)] : []),
  ].join(' ')
}

/** A rest as it is shown, to five seconds, e.g. `"2:30"`. */
const formatRest = (rest: Duration.Duration): string => {
  const roundedSeconds = roundedRestSecondsOf(rest)
  return `${Math.floor(roundedSeconds / 60)}:${String(roundedSeconds % 60).padStart(2, '0')}`
}

/** The rest {@link formatRest} shows, for a screen reader, e.g. `"2 minutes 30 seconds"`. */
const restInWords = (rest: Duration.Duration): string => secondsInWords(roundedRestSecondsOf(rest))

/** How long a set took as it is shown, e.g. `"34 s"`. */
const formatTook = (took: Duration.Duration): string => `${wholeSecondsOf(took)} s`

/** How long a set took, for a screen reader, e.g. `"34 seconds"`. */
const tookInWords = (took: Duration.Duration): string => secondsInWords(wholeSecondsOf(took))

/** How long a workout took, to the minute, e.g. `"41 min"`. */
const formatWorkoutLength = (length: Duration.Duration): string =>
  `${Math.round(Duration.toMinutes(length))} min`

export { formatRest, formatTook, formatWorkoutLength, restInWords, tookInWords }
