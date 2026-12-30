/**
 * The strokes of series in an order, first to last: red, orange, yellow, green,
 * blue, purple, as `light-dark(<light scheme>, <dark scheme>)`, which follows the
 * `color-scheme` the theme sets on the root for `data-color-scheme`.
 *
 * @remarks
 * Lightness steps between neighbours, so each pair passes the dataviz skill's
 * colour-blind and normal-vision checks against `--color-background` in its
 * scheme, the last against the first too. The yellow is an ochre in light: a
 * yellow line on a light card is too faint to follow. The blues are the theme's
 * `--color-accent-6` (light) and `--color-series-1` (dark).
 */
const ORDERED_STROKES = [
  'light-dark(#b3132d, #d63a48)',
  'light-dark(#de5a18, #f27a2c)',
  'light-dark(#c7a01e, #ecc53c)',
  'light-dark(#1f8f2a, #4cb85a)',
  'light-dark(#5680e6, #426dd7)',
  'light-dark(#6a2ea6, #c08ef5)',
] as const

/**
 * The stroke of the series at `index` in an order. Past the sixth the order
 * starts again at red, which no neighbour of it wears.
 */
const seriesStrokeAt = (index: number): string => ORDERED_STROKES[index % ORDERED_STROKES.length]

export { seriesStrokeAt }
