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

/** The shape of the footer's status line (`FINAL RESULTS`), which a test's name can have too (`DRUG SCREEN RESULTS`). */
const STATUS_PATTERN = /^[A-Z ]+RESULTS$/

/** The words a report's status line is known to start with. */
const REPORT_STATUS_WORDS: readonly string[] = [
  'FINAL',
  'PARTIAL',
  'PRELIMINARY',
  'INTERIM',
  'AMENDED',
  'CORRECTED',
]

/** Whether `cell` prints a report's status: the shape of one, starting with a word of {@link REPORT_STATUS_WORDS}. */
const isReportStatus = ({ text }: Table.Cell): boolean =>
  STATUS_PATTERN.test(text) && REPORT_STATUS_WORDS.some((word) => text.startsWith(`${word} `))

/** The footer's page index, `Page n of N`, wherever on a line it is printed. */
const PAGE_INDEX_PATTERN = /\bPage (\d+) of \d+\b/

/** Whether `line` is a footer note printed in the grid's left margin. */
const isNote = (line: Table.Line): boolean => {
  const first = line.cells[0]
  return first !== undefined && NOTE_PREFIXES.some((prefix) => first.text.startsWith(prefix))
}

/**
 * The footer's status cell (`FINAL RESULTS`), whichever line it shares, or
 * `''`: the first that starts with a known status word, else the first of a
 * status line's shape.
 */
const statusFromLines = (lines: readonly Table.Line[]): string => {
  const shapedAsStatus = lines
    .flatMap((line) => line.cells)
    .filter(({ text }) => STATUS_PATTERN.test(text))
  return (shapedAsStatus.find(isReportStatus) ?? shapedAsStatus[0])?.text ?? ''
}

/**
 * The `n` of the footer's `Page n of N`, or `None` when the footer prints
 * none. The parse does not read it: a page belongs to the report whose
 * `Lab No` it prints, whatever its index says.
 */
const pageIndexFromLines = (lines: readonly Table.Line[]): Option.Option<number> =>
  Arr.findFirst(lines, (line) =>
    Option.fromNullable(PAGE_INDEX_PATTERN.exec(Table.lineText(line))?.[1]).pipe(Option.map(Number))
  )

/** The fewest neighbouring cells of `cells` that print the page index between them, or none. */
const pageIndexCellsOf = (cells: readonly Table.Cell[]): readonly Table.Cell[] =>
  cells
    .flatMap((_, start) =>
      cells.slice(start).map((__, length) => cells.slice(start, start + length + 1))
    )
    .toSorted((a, b) => a.length - b.length)
    .find((run) => PAGE_INDEX_PATTERN.test(run.map(({ text }) => text).join(' '))) ?? []

/**
 * The least `x` a note's second run can print at: past `Lab - `, which starts
 * at 14. A run left of it was printed over the note, by another line.
 */
const NOTE_CONTINUES_X = 32

/** The cells of `line` but for a footer note's: all of them on a line with no note. */
const cellsBesideNote = (line: Table.Line): readonly Table.Cell[] => {
  if (!isNote(line)) return line.cells
  const [, ...others] = line.cells
  return others.some(({ x }) => x < NOTE_CONTINUES_X) ? others : []
}

/**
 * The cells of a footer line but for what the footer itself prints (a note,
 * the report's status and the page index): what else was printed close enough
 * to share their line.
 */
const cellsBesideFooterText = (line: Table.Line): readonly Table.Cell[] => {
  const indexCells = pageIndexCellsOf(line.cells)
  return cellsBesideNote(line).filter((cell) => !isReportStatus(cell) && !indexCells.includes(cell))
}

export { cellsBesideFooterText, isNote, pageIndexFromLines, REPORT_STATUS_WORDS, statusFromLines }
