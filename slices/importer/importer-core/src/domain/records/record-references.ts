/**
 * Record references: what an import's records say of each other by their
 * references, before any is resolved.
 *
 * @packageDocumentation
 */
import type { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import type { FileSetId } from '@wildflowerhealthio/importer-fundamentals'
import { type Array as Arr, HashMap, Option } from 'effect'

import type { FormatKind } from '../../formats/index.ts'
import type * as RecordKeyIndex from './record-key-index.ts'
import type * as RecordKey from './record-key.ts'

/** A logical reference that names a record of an import, and the key of the record it names. */
interface NamedRecord {
  readonly logicalReference: LogicalReference.Type
  readonly key: RecordKey.Type
}

/**
 * A logical reference by an identifier several records of an import carry:
 * `keys`, the records it could name, at least two, and `keyByFileSet`, the
 * one of them each file set that holds only one means by it.
 */
interface SharedReference {
  readonly logicalReference: LogicalReference.Type
  readonly keys: Arr.NonEmptyReadonlyArray<RecordKey.Type>
  readonly keyByFileSet: HashMap.HashMap<FileSetId.Type<FormatKind>, RecordKey.Type>
}

/** A record that references one of several records of the import, `keys`, by an identifier they share, in a file that does not say which it means. */
interface UnclearReferral {
  readonly referrer: RecordKey.Type
  readonly keys: Arr.NonEmptyReadonlyArray<RecordKey.Type>
}

/**
 * Who references each record of an import, the logical references that name
 * a record of the import, the import's external references, and the record
 * key index the import's references are read through.
 */
interface Type {
  /**
   * Each record another record of the import references, beside its
   * referrers: the records whose resource holds a reference that names it,
   * by its provisional literal, its source URL or a logical reference
   * (`RecordKeyIndex.namedRecordKeysIn`), in plan order, each once. A
   * record is never its own referrer.
   */
  readonly referrers: HashMap.HashMap<RecordKey.Type, Arr.NonEmptyReadonlyArray<RecordKey.Type>>
  /**
   * Each logical reference by a qualified identifier a record of the import
   * carries that could name one of them alone, beside its key: one per
   * identifier, in the order the identifiers are first carried.
   */
  readonly named: readonly NamedRecord[]
  /**
   * Each logical reference by a qualified identifier that could name several
   * of them, in the same order. A record's own file set says which it means
   * (`RecordKeyIndex.recordKeyNamedByLogicalReference`); one no file set
   * says it of lands once they all go into one record
   * (`ReferenceTable.resolve`).
   */
  readonly shared: readonly SharedReference[]
  /** Each reference that is one of several records' and names none of them (`RecordKeyIndex.recordKeysSharing`), by the record that holds it, in plan order. */
  readonly unclearReferrals: readonly UnclearReferral[]
  /**
   * Each distinct external reference, in record order: an unlinked reference
   * a record's resource holds that points outside the import, since no
   * record of the import carries its identifier.
   */
  readonly external: readonly LogicalReference.Type[]
  /**
   * The import's record key index, made once per read
   * (`RecordKeyIndex.make` of the records, `named` and `shared`): the one
   * `referrers` were read through, and the one Resolve reads what a
   * reference names through.
   */
  readonly recordKeyIndex: RecordKeyIndex.Type
}

/**
 * The record references of each record's `referrers`, `named` records, and
 * `shared`, unclear and `external` references, beside the `recordKeyIndex` the referrers were
 * read through.
 */
const make = ({
  referrers,
  named,
  shared,
  unclearReferrals,
  external,
  recordKeyIndex,
}: Type): Type => ({
  referrers,
  named,
  shared,
  unclearReferrals,
  external,
  recordKeyIndex,
})

/** Whether another record of the import references the record under `key`. */
const isReferenced = (recordReferences: Type, key: RecordKey.Type): boolean =>
  HashMap.has(recordReferences.referrers, key)

/**
 * The records holding a reference that names the record under `key`, in
 * plan order, each once; none when nothing else references it.
 */
const referrersOf = (recordReferences: Type, key: RecordKey.Type): readonly RecordKey.Type[] =>
  HashMap.get(recordReferences.referrers, key).pipe(Option.getOrElse(() => []))

export { isReferenced, make, referrersOf }
export type { NamedRecord, SharedReference, Type, UnclearReferral }
