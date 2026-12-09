/**
 * Source file selection: which server source files a reviewer has selected,
 * by id, and the rules a host's cap puts on selecting another.
 *
 * @remarks
 * A cap of one is a host with nowhere to put a twelve-file pick (the
 * anonymizer's `serverSource` slot): its rows are radios, so selecting one
 * replaces the selection, and no row goes dead. Any other cap leaves the
 * selection as it is once reached, and the unselected rows are disabled.
 *
 * @packageDocumentation
 */
import { HashSet, Option } from 'effect'

/** The ids of the selected source files. */
type Type = HashSet.HashSet<string>

/** Nothing selected. */
const empty: Type = HashSet.empty()

/** Whether a host capping the selection at `maxPicks` takes exactly one file. */
const takesOne = (maxPicks: Option.Option<number>): boolean => Option.contains(maxPicks, 1)

/**
 * Whether `selection` has reached `maxPicks`, so the rows not in it are
 * disabled. Never under a cap of one, whose radios replace one another.
 */
const isCapReached = (maxPicks: Option.Option<number>, selection: Type): boolean =>
  !takesOne(maxPicks) && Option.exists(maxPicks, (cap) => HashSet.size(selection) >= cap)

/**
 * `selection` once the row under `id` is toggled: unselected when it was
 * selected; else, under a cap of one, the only one selected; else added,
 * unless the cap is reached.
 */
const toggled = (maxPicks: Option.Option<number>, selection: Type, id: string): Type => {
  if (HashSet.has(selection, id)) return HashSet.remove(selection, id)
  if (takesOne(maxPicks)) return HashSet.make(id)
  if (isCapReached(maxPicks, selection)) return selection
  return HashSet.add(selection, id)
}

export { empty, isCapReached, takesOne, toggled }
export type { Type }
