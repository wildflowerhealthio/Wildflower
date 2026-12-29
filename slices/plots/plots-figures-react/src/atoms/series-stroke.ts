/**
 * The stroke of the series at `index` of `count` in an order: one hue, faint
 * for the first and full for the last, or for a series alone.
 *
 * @remarks
 * Mixed evenly in OKLab between two steps of the accent ramp, so neighbours
 * differ by as much in dark mode as in light. The ramp's own steps between
 * them do not: in dark mode two are too close to tell apart.
 */
const seriesStrokeAt = (index: number, count: number): string => {
  const fractionAlong = count <= 1 ? 1 : index / (count - 1)
  return `color-mix(in oklab, var(--color-accent-3) ${Math.round(100 * fractionAlong)}%, var(--color-accent-7))`
}

export { seriesStrokeAt }
