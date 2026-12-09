/**
 * Source file selection: which server source files a reviewer has selected,
 * as their rows in the order the server lists them, and the rules a host's
 * cap puts on selecting another.
 *
 * @remarks
 * It holds the rows rather than their ids, so the selected files can be
 * fetched once the page of the list that showed them is no longer loaded,
 * and in the server's order rather than the order they were ticked, so a
 * pick's files are handed on as they are listed.
 *
 * A cap of one is a host with nowhere to put a twelve-file pick (the
 * anonymizer's `serverSource` slot): its rows are radios, so selecting one
 * replaces the selection, and no row goes dead. Any other cap leaves the
 * selection as it is once reached, and the unselected rows are disabled.
 *
 * @packageDocumentation
 */
import { Array as Arr, Option } from 'effect'

import type { SourceFileRow } from '../../queries/source-files.ts'

/** The selected source files' rows, in the order the server lists them. */
type Type = readonly SourceFileRow[]

/** Nothing selected. */
const empty: Type = []

/** Whether the row under `id` is selected. */
const isSelected = (selection: Type, id: string): boolean =>
  selection.some((selected) => selected.id === id)

/** Whether a host capping the selection at `maxPicks` takes exactly one file. */
const takesOne = (maxPicks: Option.Option<number>): boolean => Option.contains(maxPicks, 1)

/**
 * Whether `selection` has reached `maxPicks`, so the rows not in it are
 * disabled. Never under a cap of one, whose radios replace one another.
 */
const isCapReached = (maxPicks: Option.Option<number>, selection: Type): boolean =>
  !takesOne(maxPicks) && Option.exists(maxPicks, (cap) => selection.length >= cap)

/**
 * `selection` with `row` in its listed place: before the first selected row
 * the server lists after it (`listed`), else last. A selected row the list
 * no longer holds keeps its place.
 */
const withRowInListedPlace = (
  listed: readonly SourceFileRow[],
  selection: Type,
  row: SourceFileRow
): Type => {
  const listedAfterRow = new Set(
    Arr.dropWhile(listed, (one) => one.id !== row.id)
      .slice(1)
      .map((one) => one.id)
  )
  return Arr.findFirstIndex(selection, (selected) => listedAfterRow.has(selected.id)).pipe(
    Option.flatMap((index) => Arr.insertAt(selection, index, row)),
    Option.getOrElse(() => Arr.append(selection, row))
  )
}

/**
 * `selection` once `row`, one of the rows the server lists (`listed`), is
 * toggled: unselected when it was selected; else, under a cap of one, the
 * only one selected; else added in its listed place, unless the cap is
 * reached.
 */
const toggled = (
  maxPicks: Option.Option<number>,
  listed: readonly SourceFileRow[],
  selection: Type,
  row: SourceFileRow
): Type => {
  if (isSelected(selection, row.id)) return selection.filter((selected) => selected.id !== row.id)
  if (takesOne(maxPicks)) return [row]
  if (isCapReached(maxPicks, selection)) return selection
  return withRowInListedPlace(listed, selection, row)
}

export { empty, isCapReached, isSelected, takesOne, toggled }
export type { Type }
