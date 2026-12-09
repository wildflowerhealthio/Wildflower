/**
 * Source file selection: which server source files a reviewer has selected,
 * as their rows keyed by id, and the rules a host's cap puts on selecting
 * another.
 *
 * @remarks
 * It holds the rows rather than their ids, so the selected files can be
 * fetched once the page of the list that showed them is no longer loaded.
 *
 * A cap of one is a host with nowhere to put a twelve-file pick (the
 * anonymizer's `serverSource` slot): its rows are radios, so selecting one
 * replaces the selection, and no row goes dead. Any other cap leaves the
 * selection as it is once reached, and the unselected rows are disabled.
 *
 * @packageDocumentation
 */
import { Array as Arr, HashMap, Option } from 'effect'

import type { SourceFileRow } from '../../queries/source-files.ts'

/** The selected source files' rows, by id. */
type Type = HashMap.HashMap<string, SourceFileRow>

/** Nothing selected. */
const empty: Type = HashMap.empty()

/** Whether a host capping the selection at `maxPicks` takes exactly one file. */
const takesOne = (maxPicks: Option.Option<number>): boolean => Option.contains(maxPicks, 1)

/**
 * Whether `selection` has reached `maxPicks`, so the rows not in it are
 * disabled. Never under a cap of one, whose radios replace one another.
 */
const isCapReached = (maxPicks: Option.Option<number>, selection: Type): boolean =>
  !takesOne(maxPicks) && Option.exists(maxPicks, (cap) => HashMap.size(selection) >= cap)

/**
 * `selection` once `row` is toggled: unselected when it was selected; else,
 * under a cap of one, the only one selected; else added, unless the cap is
 * reached.
 */
const toggled = (maxPicks: Option.Option<number>, selection: Type, row: SourceFileRow): Type => {
  if (HashMap.has(selection, row.id)) return HashMap.remove(selection, row.id)
  if (takesOne(maxPicks)) return HashMap.make([row.id, row])
  if (isCapReached(maxPicks, selection)) return selection
  return HashMap.set(selection, row.id, row)
}

/**
 * The rows of `selection` in the order the list shows them (`listed`), then
 * any the list no longer holds: the order the selected files are fetched and
 * handed on in, so a pick's files come in the server's order, not the order
 * they were ticked.
 */
const inListedOrder = (
  selection: Type,
  listed: readonly SourceFileRow[]
): readonly SourceFileRow[] => [
  ...Arr.filter(listed, (row) => HashMap.has(selection, row.id)),
  ...HashMap.values(
    HashMap.removeMany(
      selection,
      listed.map((row) => row.id)
    )
  ),
]

export { empty, inListedOrder, isCapReached, takesOne, toggled }
export type { Type }
