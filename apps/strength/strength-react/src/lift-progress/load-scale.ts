import { LiftProgress, WorkoutProcedure } from '@wildflowerhealthio/strength-core'
import { Array as Arr, DateTime, Option } from 'effect'

/** The box a chart draws its points in, in SVG user units. */
interface PlotArea {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

/** A load scale: a plot area, and the load at its top edge (0 is at the bottom). */
interface LoadScale {
  readonly plotArea: PlotArea
  readonly loadAtTop: number
}

/** An attempt placed in a plot area. */
interface PlacedAttempt {
  readonly judgedAttempt: LiftProgress.JudgedAttempt
  readonly x: number
  readonly y: number
}

/** Where a label's text runs from its point, as SVG's `text-anchor` says. */
type LabelAnchor = 'start' | 'middle' | 'end'

/** A point's label: its attempt, its text and where it is drawn. */
interface PointLabel {
  readonly placed: PlacedAttempt
  readonly text: string
  readonly x: number
  readonly y: number
  readonly anchor: LabelAnchor
  /** Below the point (the text hangs from `y`) rather than above it (sitting on `y`). */
  readonly below: boolean
}

/** The labels' font size, in SVG user units. */
const LABEL_FONT_SIZE = 11
/** A generous width per character of a label, for telling whether two labels collide. */
const LABEL_CHARACTER_WIDTH = 7
/** How near an edge a point label turns to read inward rather than centred. */
const LABEL_EDGE = 28
/** The gap between a point's mark and its label. */
const LABEL_GAP = 5
/** The least room between a point and the baseline for its label to sit below it. */
const ROOM_BELOW = 20

/** Where a label's box starts, as a share of its width left of its anchor point. */
const LEFT_SHARE_OF: { readonly [Anchor in LabelAnchor]: number } = {
  start: 0,
  middle: 0.5,
  end: 1,
}

/** When an attempt's workout started, in epoch milliseconds. */
const startMillisOf = (judgedAttempt: LiftProgress.JudgedAttempt): number =>
  DateTime.toEpochMillis(WorkoutProcedure.startOf(LiftProgress.workoutProcedureOf(judgedAttempt)))

/**
 * Where a load sits on a scale: linear from 0 at the bottom edge to
 * `loadAtTop` at the top.
 *
 * @remarks
 * The scale starts at 0 because a load is an amount lifted: a climb from 45 lb
 * to 90 lb is drawn as the doubling it is, and a deload drops by its true
 * share.
 */
const yOfLoad = ({ plotArea, loadAtTop }: LoadScale, loadValue: number): number =>
  plotArea.bottom - ((plotArea.bottom - plotArea.top) * loadValue) / loadAtTop

/**
 * A run's attempts placed on a load scale: x by when the workout started,
 * from the first workout at the left edge to the latest at the right (in the
 * middle when every one started at one instant, as a lone one does), so a break from lifting shows as a gap; y by load
 * ({@link yOfLoad}). Points are joined straight, never smoothed.
 */
const placedAttemptsOf = ({
  loadScale,
  unitRun,
}: {
  readonly loadScale: LoadScale
  readonly unitRun: LiftProgress.UnitRun
}): Arr.NonEmptyArray<PlacedAttempt> => {
  const { plotArea } = loadScale
  const firstMillis = startMillisOf(Arr.headNonEmpty(unitRun))
  const spanMillis = startMillisOf(Arr.lastNonEmpty(unitRun)) - firstMillis
  const width = plotArea.right - plotArea.left
  return Arr.map(unitRun, (judgedAttempt) => ({
    judgedAttempt,
    x:
      spanMillis === 0
        ? plotArea.left + width / 2
        : plotArea.left + (width * (startMillisOf(judgedAttempt) - firstMillis)) / spanMillis,
    y: yOfLoad(loadScale, LiftProgress.loadValueOf(judgedAttempt)),
  }))
}

/** The heaviest load of a run. */
const heaviestLoadValueOf = (unitRun: LiftProgress.UnitRun): number =>
  Math.max(...unitRun.map(LiftProgress.loadValueOf))

/**
 * Round gridline values from 0 up to just above `heaviest`: at most five
 * steps of 1, 2, 2.5 or 5 times a power of ten (`[0, 50, 100, 150]` for 135).
 * A heaviest load of 0 still gets one step, so the scale has a height.
 */
const gridLoadValuesOf = (heaviest: number): Arr.NonEmptyArray<number> => {
  const roughStep = Math.max(heaviest, 1) / 5
  const magnitude = 10 ** Math.floor(Math.log10(roughStep))
  const step =
    [1, 2, 2.5, 5]
      .map((multiple) => multiple * magnitude)
      .find((candidate) => candidate >= roughStep) ?? 10 * magnitude
  const steps = Math.max(1, Math.ceil(heaviest / step))
  return Arr.makeBy(steps + 1, (index) => index * step)
}

/** A polyline's `points` through the placed attempts, in order. */
const polylinePointsOf = (placedAttempts: readonly PlacedAttempt[]): string =>
  placedAttempts.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')

/** Where a label anchors at `x`: inward at either edge of the plot area, centred elsewhere. */
const labelAnchorOf = (plotArea: PlotArea, x: number): LabelAnchor => {
  if (x - plotArea.left < LABEL_EDGE) return 'start'
  if (plotArea.right - x < LABEL_EDGE) return 'end'
  return 'middle'
}

/**
 * A point's label: above the point, or below it when the line from its
 * neighbour comes from above (the label above would sit on the line) and
 * there is room above the baseline.
 */
const pointLabelOf = ({
  plotArea,
  markRadius,
  placed,
  neighbour,
  text,
}: {
  readonly plotArea: PlotArea
  readonly markRadius: number
  readonly placed: PlacedAttempt
  readonly neighbour: Option.Option<PlacedAttempt>
  readonly text: string
}): PointLabel => {
  const below =
    plotArea.bottom - placed.y >= ROOM_BELOW &&
    neighbour.pipe(Option.exists((other) => other.y < placed.y))
  return {
    placed,
    text,
    x: placed.x,
    y: below ? placed.y + markRadius + LABEL_GAP : placed.y - markRadius - LABEL_GAP,
    anchor: labelAnchorOf(plotArea, placed.x),
    below,
  }
}

/** The box a label's text covers, generously, in SVG user units. */
interface LabelBox {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

/** The box a label's text covers: its width from its length, placed by its anchor and side. */
const labelBoxOf = (label: PointLabel): LabelBox => {
  const width = label.text.length * LABEL_CHARACTER_WIDTH
  const left = label.x - width * LEFT_SHARE_OF[label.anchor]
  const top = label.below ? label.y : label.y - LABEL_FONT_SIZE
  return { left, right: left + width, top, bottom: top + LABEL_FONT_SIZE }
}

/** Whether two labels' text would overprint, judged on their boxes. */
const labelsCollide = (one: PointLabel, other: PointLabel): boolean => {
  const oneBox = labelBoxOf(one)
  const otherBox = labelBoxOf(other)
  return (
    oneBox.left < otherBox.right &&
    otherBox.left < oneBox.right &&
    oneBox.top < otherBox.bottom &&
    otherBox.top < oneBox.bottom
  )
}

/**
 * The labelled points of a run: its latest attempt; its first, when its label
 * clears the latest's, as it does unless every attempt started at one
 * instant; and its peak (`LiftProgress.peakOf`) when that is heavier than
 * both and its label clears theirs. A label that would overprint another is
 * left off rather than moved: the table beside the chart names every load.
 *
 * @param labelText - What a point's label says, e.g. its load
 */
const pointLabelsOf = ({
  plotArea,
  markRadius,
  placedAttempts,
  labelText,
}: {
  readonly plotArea: PlotArea
  readonly markRadius: number
  readonly placedAttempts: Arr.NonEmptyReadonlyArray<PlacedAttempt>
  readonly labelText: (judgedAttempt: LiftProgress.JudgedAttempt) => string
}): Arr.NonEmptyReadonlyArray<PointLabel> => {
  const labelFor = (placed: PlacedAttempt, neighbour: Option.Option<PlacedAttempt>): PointLabel =>
    pointLabelOf({ plotArea, markRadius, placed, neighbour, text: labelText(placed.judgedAttempt) })
  const first = Arr.headNonEmpty(placedAttempts)
  const latest = Arr.lastNonEmpty(placedAttempts)
  const latestLabel = labelFor(latest, Arr.get(placedAttempts, placedAttempts.length - 2))
  if (placedAttempts.length === 1) return [latestLabel]
  const firstLabel = Option.liftPredicate(
    labelFor(first, Arr.get(placedAttempts, 1)),
    (label) => !labelsCollide(label, latestLabel)
  )
  const peak = LiftProgress.peakOf(Arr.map(placedAttempts, ({ judgedAttempt }) => judgedAttempt))
  const peakLabel = Arr.findFirst(
    placedAttempts,
    ({ judgedAttempt }) =>
      judgedAttempt === peak &&
      LiftProgress.loadValueOf(peak) > LiftProgress.loadValueOf(first.judgedAttempt) &&
      LiftProgress.loadValueOf(peak) > LiftProgress.loadValueOf(latest.judgedAttempt)
  ).pipe(
    Option.map((placed) => labelFor(placed, Option.none())),
    Option.filter(
      (label) =>
        !labelsCollide(label, latestLabel) &&
        !Option.exists(firstLabel, (shownFirstLabel) => labelsCollide(label, shownFirstLabel))
    )
  )
  return Arr.append(Arr.getSomes([firstLabel, peakLabel]), latestLabel)
}

export {
  gridLoadValuesOf,
  heaviestLoadValueOf,
  placedAttemptsOf,
  pointLabelsOf,
  polylinePointsOf,
  yOfLoad,
}
export type { LoadScale, PlacedAttempt, PlotArea, PointLabel }
