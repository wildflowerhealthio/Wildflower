/**
 * File set member: what it means for a value to be of a record that is a
 * member of file sets of the import, and what can be asked of its
 * membership through the value.
 *
 * @packageDocumentation
 */
import type { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr } from 'effect'

import type { FormatKind } from '../../formats/index.ts'

/**
 * The property a value answers with its record's membership under. Registered
 * (`Symbol.for`), so two copies of this module in one bundle agree on it.
 */
const symbol: unique symbol = Symbol.for('@wildflowerhealthio/importer-core/FileSetMember')

/**
 * The id of a file set: a `FileSet.Id`, spelled `FormatDecode.Id` because
 * `records/` comes before `batch/`.
 */
type FileSetId = FormatDecode.Id<FormatKind>

/**
 * One appearance of a record in a file set, which is one copy of it
 * (`PlacedResource.Type`). A record is a member of a file set in one of two
 * ways:
 *
 * - The file set **holds** the record: one of its files contains the record itself,
 *   which the format decoded.
 * - The file set **names** the record: one of its resources references the record and
 *   none of its files contains it, so Place built a placeholder from the
 *   reference.
 */
interface Appearance {
  readonly fileSetId: FileSetId
  /** Whether the file set holds the record; `false` when it only names it. */
  readonly holds: boolean
}

/**
 * One record's membership of the import's file sets: each of its
 * appearances, in plan order, and the file set its resource was taken from.
 *
 * @remarks
 * `takenFrom` is the file set of the appearance that prevails, which Group
 * decides (`IncomingRecord.fromPlacedResources`): it is always the file set
 * of one of `appearances`, and of one that holds the record when any does.
 */
interface Membership {
  readonly appearances: Arr.NonEmptyReadonlyArray<Appearance>
  readonly takenFrom: FileSetId
}

/**
 * A value of a record that is a member of file sets: it answers with the
 * record's membership ({@link Membership}).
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
  readonly [symbol]: () => Membership
}

/**
 * The membership of `holder`'s record, for a value that holds `holder` to
 * answer with. To ask something of it, use the functions below.
 */
const membershipOf = (holder: Type): Membership => holder[symbol]()

/** The id of every file set that holds `holder`'s record, each once, in plan order. */
const heldBy = (holder: Type): readonly FileSetId[] =>
  Arr.dedupe(
    membershipOf(holder)
      .appearances.filter(({ holds }) => holds)
      .map(({ fileSetId }) => fileSetId)
  )

/**
 * The id of every file set that names `holder`'s record and does not hold
 * it, each once, in plan order.
 */
const namedBy = (holder: Type): readonly FileSetId[] => {
  const holding = heldBy(holder)
  return memberOf(holder).filter((fileSetId) => !holding.includes(fileSetId))
}

/**
 * The id of every file set `holder`'s record is a member of, held by it or
 * named by it, each once, in plan order.
 */
const memberOf = (holder: Type): Arr.NonEmptyReadonlyArray<FileSetId> =>
  Arr.dedupe(Arr.map(membershipOf(holder).appearances, ({ fileSetId }) => fileSetId))

/**
 * The id of the file set `holder`'s resource was taken from, which the plan
 * lists the record under.
 */
const takenFrom = (holder: Type): FileSetId => membershipOf(holder).takenFrom

/**
 * Whether `holder`'s record is a placeholder: no file set holds it, so each
 * of its copies was built from a reference that names it.
 */
const isPlaceholder = (holder: Type): boolean =>
  !membershipOf(holder).appearances.some(({ holds }) => holds)

export { heldBy, isPlaceholder, memberOf, membershipOf, namedBy, symbol, takenFrom }
export type { Appearance, FileSetId, Membership, Type }
