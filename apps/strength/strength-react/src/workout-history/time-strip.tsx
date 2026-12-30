import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { PerformedWorkout } from '@wildflowerhealthio/strength-core'
import { Array as Arr, Option } from 'effect'
import type { JSX } from 'react'

import { formatRest, restInWords } from '../duration-format.ts'
import { type PlacedSet, timeStripLayoutOf } from './time-strip-layout.ts'
import styles from './time-strip.module.css'

const HEIGHT = 20
const REPS_BASELINE = 10
const BLOCK_HEIGHT = 5
/** The dots under the figure of a set not clean, between it and the line. */
const NOT_CLEAN_DOTS_Y = 12
/** The line of time, through the middle of the blocks. */
const LINE_Y = 16.5

const listFormat = new Intl.ListFormat('en-US', { type: 'conjunction' })

/** The time before a set in words, e.g. `"2 minutes 30 seconds"`. */
const timeBeforeInWords = ({ timing }: PerformedWorkout.PerformedSet): string =>
  timing.pipe(
    Option.flatMap(({ timeBefore }) => timeBefore),
    Option.match({
      onNone: () => 'not known',
      onSome: PerformedWorkout.TimeBefore.$match({
        RestInLift: ({ rest }) => restInWords(rest),
        RestAfterLift: ({ rest }) => restInWords(rest),
        SinceTimedSet: ({ elapsed, setNumber }) => `${restInWords(elapsed)} since set ${setNumber}`,
      }),
    })
  )

/** What the drawing says to a screen reader: every set's reps, short or not clean, the rests between, and the sets not timed. */
const stripInWords = (performedSets: readonly PerformedWorkout.PerformedSet[]): string => {
  const reps = performedSets.map((performedSet) => {
    const marks = [
      ...(performedSet.isShort ? ['short'] : []),
      ...(PerformedWorkout.isClean(performedSet) ? [] : ['not clean']),
    ]
    return `${PerformedWorkout.repsOf(performedSet)}${marks.length === 0 ? '' : ` (${marks.join(', ')})`}`
  })
  const untimedSetNumbers = performedSets
    .filter((performedSet) => !PerformedWorkout.isTimed(performedSet))
    .map(({ setNumber }) => String(setNumber))
  return [
    `${listFormat.format(reps)} reps.`,
    `Rest between sets: ${listFormat.format(performedSets.slice(1).map(timeBeforeInWords))}.`,
    ...(untimedSetNumbers.length === 0
      ? []
      : [
          `${untimedSetNumbers.length === 1 ? 'Set' : 'Sets'} ${listFormat.format(untimedSetNumbers)} not timed.`,
        ]),
  ].join(' ')
}

/** One set's reps over its block on the line of time, or over a dot when it isn't timed. */
const SetMark = ({
  placedSet: { performedSet, centre, block },
  across,
}: {
  readonly placedSet: PlacedSet
  /** A place in the drawing's px as a share of its width. */
  readonly across: (px: number) => string
}): JSX.Element => (
  <g
    className={cn(
      performedSet.isShort ? styles['time-strip__set--short'] : null,
      PerformedWorkout.isClean(performedSet) ? null : styles['time-strip__set--not-clean'],
      Option.isNone(block) ? styles['time-strip__set--untimed'] : null
    )}
  >
    <text className={styles['time-strip__reps']} x={across(centre)} y={REPS_BASELINE}>
      {PerformedWorkout.repsOf(performedSet)}
    </text>
    {PerformedWorkout.isClean(performedSet) ? null : (
      // Three dots under the figure, in px about its centre: SVG text draws no dotted underline.
      <svg x={across(centre)} y={NOT_CLEAN_DOTS_Y} overflow="visible">
        <line className={styles['time-strip__not-clean-dots']} x1={-3} x2={3.5} y1={0} y2={0} />
      </svg>
    )}
    {block.pipe(
      Option.map(({ left, width }) => (
        <rect
          key="mark"
          className={styles['time-strip__block']}
          x={across(left)}
          y={LINE_Y - BLOCK_HEIGHT / 2}
          width={across(width)}
          height={BLOCK_HEIGHT}
          rx={1.5}
        />
      )),
      Option.getOrElse(() => (
        <circle
          key="mark"
          className={styles['time-strip__untimed-dot']}
          cx={across(centre)}
          cy={LINE_Y}
          r={2}
        />
      ))
    )}
  </g>
)

/**
 * A lift's sets on a line of time: a block as wide as each set took, the
 * gaps the rests, the reps above. A set that isn't timed is a pale hollow dot,
 * and past the first or last timed set the line to it is dotted. A set that
 * fell short is red, and the reps of one not clean are dotted under.
 *
 * @remarks
 * Drawn at {@link timeStripLayoutOf}'s width, or its row's when that is less:
 * the marks sit at percentages of the width, so a lift too long for its row
 * has them drawn together, its figures still full size.
 */
const TimeStrip = ({
  performedSets,
}: {
  readonly performedSets: readonly PerformedWorkout.PerformedSet[]
}): JSX.Element => {
  const { width, placedSets, cutRests } = timeStripLayoutOf(performedSets)
  const across = (px: number): string => `${(100 * px) / width}%`
  const blocks = Arr.filterMap(placedSets, ({ block }) => block)
  return (
    <svg
      className={styles['time-strip']}
      width={width}
      height={HEIGHT}
      role="img"
      aria-label={stripInWords(performedSets)}
    >
      <line
        className={styles['time-strip__order-line']}
        x1={across(Math.min(...placedSets.map(({ centre }) => centre)))}
        x2={across(Math.max(...placedSets.map(({ centre }) => centre)))}
        y1={LINE_Y}
        y2={LINE_Y}
      />
      <line
        className={styles['time-strip__time-line']}
        x1={across(Math.min(...blocks.map(({ left }) => left)))}
        x2={across(Math.max(...blocks.map((block) => block.left + block.width)))}
        y1={LINE_Y}
        y2={LINE_Y}
      />
      {cutRests.map(({ rest, centre }) => (
        <text
          key={centre}
          className={styles['time-strip__cut-rest']}
          x={across(centre)}
          y={LINE_Y + 3.5}
        >
          {formatRest(rest)}
        </text>
      ))}
      {placedSets.map((placedSet) => (
        <SetMark key={placedSet.performedSet.setNumber} placedSet={placedSet} across={across} />
      ))}
    </svg>
  )
}

export { TimeStrip }
