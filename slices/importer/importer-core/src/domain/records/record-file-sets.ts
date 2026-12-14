/**
 * Record file sets: what it means for a value to hold the file sets one
 * record of the import is in, and what can be asked of them through the
 * value.
 *
 * @packageDocumentation
 */
import type { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr } from 'effect'

import type { FormatKind } from '../../formats/index.ts'

/**
 * The property a value answers with its record's file sets under. Registered
 * (`Symbol.for`), so two copies of this module in one bundle agree on it.
 */
const symbol: unique symbol = Symbol.for('@wildflowerhealthio/importer-core/RecordFileSets')

/**
 * The id of a file set: a `FileSet.Id`, spelled `FormatDecode.Id` because
 * `records/` comes before `batch/`.
 */
type FileSetId = FormatDecode.Id<FormatKind>

/**
 * One appearance of a record in a file set, which is one copy of it
 * (`PlacedResource.Type`). A file set is in a record in one of two ways:
 *
 * - It **holds** the record: one of its files contains the record itself,
 *   which the format decoded.
 * - It **names** the record: one of its resources references the record and
 *   none of its files contains it, so Place built a placeholder from the
 *   reference.
 */
interface Appearance {
  readonly fileSetId: FileSetId
  /** Whether the file set holds the record; `false` when it only names it. */
  readonly holds: boolean
}

/**
 * The file sets one record is in: each of its appearances, in plan order,
 * and the file set its resource was taken from.
 *
 * @remarks
 * `takenFrom` is the file set of the appearance that prevails, which Group
 * decides (`IncomingRecord.fromPlacedResources`): it is always the file set
 * of one of `appearances`, and of one that holds the record when any does.
 */
interface FileSets {
  readonly appearances: Arr.NonEmptyReadonlyArray<Appearance>
  readonly takenFrom: FileSetId
}

/**
 * A value that holds the file sets of one record ({@link FileSets}).
 *
 * @remarks
 * A placed resource, one copy of a record, answers with its one appearance,
 * taken from its own file set. An incoming record answers with the
 * appearance of each of its copies and the file set Group took its resource
 * from. A value that holds one of those (a plan entry, a resolved record, a
 * record review, a row) answers by asking it.
 *
 * Three things are asked of the answer, and they agree by construction: a
 * record is a placeholder ({@link isPlaceholder}) exactly when no file set
 * holds it ({@link heldBy} empty), and then it is taken from one that names
 * it ({@link namedBy}); any other record is taken from one that holds it.
 *
 * Only a class implements this, as a method on its prototype
 * (`RecordKeyed.Type` says why).
 */
interface Type {
  readonly [symbol]: () => FileSets
}

/**
 * The file sets `holder`'s record is in, for a value that holds `holder` to
 * answer with. To ask something of them, use the functions below.
 */
const fileSetsOf = (holder: Type): FileSets => holder[symbol]()

/** The id of every file set that holds `holder`'s record, each once, in plan order. */
const heldBy = (holder: Type): readonly FileSetId[] =>
  Arr.dedupe(
    fileSetsOf(holder)
      .appearances.filter(({ holds }) => holds)
      .map(({ fileSetId }) => fileSetId)
  )

/**
 * The id of every file set that names `holder`'s record and does not hold
 * it, each once, in plan order.
 */
const namedBy = (holder: Type): readonly FileSetId[] => {
  const holding = heldBy(holder)
  return heldOrNamedBy(holder).filter((fileSetId) => !holding.includes(fileSetId))
}

/** The id of every file set `holder`'s record is in, held or named, each once, in plan order. */
const heldOrNamedBy = (holder: Type): Arr.NonEmptyReadonlyArray<FileSetId> =>
  Arr.dedupe(Arr.map(fileSetsOf(holder).appearances, ({ fileSetId }) => fileSetId))

/**
 * The id of the file set `holder`'s resource was taken from, which the plan
 * lists the record under.
 */
const takenFrom = (holder: Type): FileSetId => fileSetsOf(holder).takenFrom

/**
 * Whether `holder`'s record is a placeholder: no file set holds it, so each
 * of its copies was built from a reference that names it.
 */
const isPlaceholder = (holder: Type): boolean =>
  !fileSetsOf(holder).appearances.some(({ holds }) => holds)

export { fileSetsOf, heldBy, heldOrNamedBy, isPlaceholder, namedBy, symbol, takenFrom }
export type { Appearance, FileSetId, FileSets, Type }
