/**
 * Record keyed: what it means for a value to be of one record of the import,
 * and what can be asked of such a value without holding its record key.
 *
 * @packageDocumentation
 */
import { Equal, Predicate } from 'effect'

import type * as RecordKey from './record-key.ts'

/**
 * The property a record-keyed value answers under. Registered (`Symbol.for`),
 * so two copies of this module in one bundle agree on it.
 */
const symbol: unique symbol = Symbol.for('@wildflowerhealthio/importer-core/RecordKeyed')

/**
 * A value of exactly one record of the import: it answers with that record's
 * key (`RecordKey.Type`), which is what makes two file-set records the same
 * record and what the plan addresses the record by. Two record-keyed values
 * are of the same record exactly when their keys are equal ({@link sameKey}),
 * whatever each of them is and at whichever step it was made.
 *
 * @remarks
 * The record key answers with itself. A file-set record, one copy of a
 * record, answers with the key its resource, source URL and importer-assigned
 * key make (`RecordKey.make`). The incoming record answers with the key Group
 * gave it, the key its copies share, and a value that holds a record-keyed
 * value (a plan entry, a resolved record) answers by asking it. So from Group
 * on the key has one home and no step copies it. A value of several records
 * (a merge sequence, a file set) is not record keyed.
 *
 * Only a class implements this, as a method on its prototype. An object
 * spread drops the prototype, so the compiler refuses a spread or a
 * hand-written literal where a record-keyed value is expected, and every one
 * comes from its module's constructors.
 */
interface Type {
  readonly [symbol]: () => RecordKey.Type
}

/**
 * The key of the record `keyed` is of: for a map or a set of record keys, or
 * a caller that only takes a key. To ask something of the key, prefer the
 * functions below.
 */
const keyOf = (keyed: Type): RecordKey.Type => keyed[symbol]()

/** Whether `value` is of one record of the import. */
const isRecordKeyed = (value: unknown): value is Type => Predicate.hasProperty(value, symbol)

/** Whether `left` and `right` are of the same record: their keys are equal. */
const sameKey = (left: Type, right: Type): boolean => Equal.equals(keyOf(left), keyOf(right))

/**
 * Whether the record `keyed` is of is keyed by identifier, one with a key
 * identifier (`RecordKey.ByIdentifier`): the one kind of record a logical
 * reference can name.
 */
const isKeyedByIdentifier = (keyed: Type): boolean => keyOf(keyed)._tag === 'ByIdentifier'

export { isKeyedByIdentifier, isRecordKeyed, keyOf, sameKey, symbol }
export type { Type }
