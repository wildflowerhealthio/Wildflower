import { Array as Arr, Option, pipe } from 'effect'

import type * as Table from './table.ts'

/**
 * The columns a LifeLabs report body row is laid out in, named by the band of
 * `x` (page points from the left margin) each occupies.
 *
 * @remarks
 * The report prints a fixed grid —
 * `Test | Flag | Result | Reference Range - Units | Lab Lic. #` — with every
 * cell left-aligned at one of a handful of
 * x positions: section headings at 0, group headings at ~14, test names at
 * ~28, flags at ~255, results and comment text at ~283, reference ranges at
 * ~391, units at ~485, lab licence numbers at ~586. The bands below sit
 * halfway between neighbours so a run that lands a point or two off (a
 * different font, a kerned first glyph) still classifies. A comment line's
 * inline tokens (`Follicular: 77-921 pmol/L`) can land in the range band too,
 * which is why a line's *kind* is decided from its leftmost cell in
 * `grid.ts` before the bands are read.
 */
type Column = 'section' | 'group' | 'name' | 'flag' | 'result' | 'range' | 'unit' | 'licence'

/** The right edge (exclusive) of each band, left to right. */
const BAND_EDGES: readonly (readonly [Column, number])[] = [
  ['section', 8],
  ['group', 22],
  ['name', 245],
  ['flag', 275],
  ['result', 385],
  ['range', 480],
  ['unit', 575],
]

/** The column a cell's left edge falls in. */
const fromCell = (cell: Table.Cell): Column => {
  for (const [column, edge] of BAND_EDGES) if (cell.x < edge) return column
  return 'licence'
}

/** The columns, left to right. */
const COLUMNS: readonly Column[] = [...BAND_EDGES.map(([column]) => column), 'licence']

/**
 * How near, in page points, a cell's left edge may sit to an edge between two
 * bands before it could as well be the neighbouring column's: each column
 * prints five to eleven points inside its band.
 */
const EDGE_MARGIN = 3

/**
 * The column `cell` could as well be in: the one across the band edge its
 * left edge sits within {@link EDGE_MARGIN} of, or `None` for a cell well
 * inside its own.
 */
const neighbourIfNearEdge = (cell: Table.Cell): Option.Option<Column> =>
  pipe(
    BAND_EDGES,
    Arr.findFirstIndex(([, edge]) => Math.abs(cell.x - edge) < EDGE_MARGIN),
    Option.flatMap((index) =>
      Arr.findFirst(COLUMNS.slice(index, index + 2), (column) => column !== fromCell(cell))
    )
  )

export { fromCell, neighbourIfNearEdge }
export type { Column }
