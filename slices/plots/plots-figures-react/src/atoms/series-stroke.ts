/** How many ordered series slots the theme has (`--color-ordered-N`). */
const ORDERED_SLOT_COUNT = 6

/**
 * The stroke of the series at `index` in an order: the theme's ordered slots,
 * red to purple, and from the seventh on red, orange and the rest again.
 */
const seriesStrokeAt = (index: number): string =>
  `var(--color-ordered-${(index % ORDERED_SLOT_COUNT) + 1})`

export { seriesStrokeAt }
