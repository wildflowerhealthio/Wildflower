import { Array as Arr, Option } from 'effect'

import * as Table from './table.ts'

/**
 * The page footer a LifeLabs report prints below the grid: the `FINAL RESULTS`
 * status line, and the `Lab - …` note that marks a body line as a footnote
 * rather than a group heading.
 *
 * @remarks
 * Read unanchored within the footer region `page.ts` hands it — the status
 * line prints a few points below the `Page n of N` index, close enough to
 * share a line with it, so it is found by scanning the region rather than by
 * fixed position.
 *
 * @packageDocumentation
 */

/**
 * A body line whose text starts with one of these is a page note printed in
 * the grid's left margin, not a group heading — the footer's prefixes.
 */
const NOTE_PREFIXES = ['Lab - ', 'One or more results on this report']

/** The status line the footer prints (`FINAL RESULTS`). */
const STATUS_PATTERN = /^[A-Z ]+RESULTS$/

/** The footer's page index, `Page n of N`, wherever on a line it is printed. */
const PAGE_INDEX_PATTERN = /\bPage (\d+) of \d+\b/

/** Whether `line` is a footer note printed in the grid's left margin. */
const isNote = (line: Table.Line): boolean => {
  const first = line.cells[0]
  return first !== undefined && NOTE_PREFIXES.some((prefix) => first.text.startsWith(prefix))
}

/** The footer's status cell (`FINAL RESULTS`), whichever line it shares, or `''`. */
const statusFromLines = (lines: readonly Table.Line[]): string =>
  lines.flatMap((line) => line.cells).find((cell) => STATUS_PATTERN.test(cell.text))?.text ?? ''

/**
 * The `n` of the footer's `Page n of N`, or `None` when the footer prints
 * none. The parse does not read it: a page belongs to the report whose
 * `Lab No` it prints, whatever its index says.
 */
const pageIndexFromLines = (lines: readonly Table.Line[]): Option.Option<number> =>
  Arr.findFirst(lines, (line) =>
    Option.fromNullable(PAGE_INDEX_PATTERN.exec(Table.lineText(line))?.[1]).pipe(Option.map(Number))
  )

/** Whether `cells` print the page index and nothing else. */
const isPageIndex = (cells: readonly Table.Cell[]): boolean =>
  /^Page \d+ of \d+$/.test(cells.map(({ text }) => text).join(' '))

/**
 * The cells of a footer line but for the status and the page index, in one
 * cell or several: what else was printed close enough to share their line.
 */
const cellsBesideStatusAndIndex = (line: Table.Line): readonly Table.Cell[] => {
  const cells = line.cells.filter(({ text }) => !STATUS_PATTERN.test(text))
  const indexCells = cells
    .flatMap((_, start) => cells.map((__, end) => cells.slice(start, end + 1)))
    .find(isPageIndex)
  return cells.filter((cell) => !(indexCells ?? []).includes(cell))
}

export { cellsBesideStatusAndIndex, isNote, pageIndexFromLines, statusFromLines }
