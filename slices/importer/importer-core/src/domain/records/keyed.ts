/**
 * Keyed: what it means for a value to be about one record of the import, and
 * so to answer with that record's key.
 *
 * @packageDocumentation
 */
import { Predicate } from 'effect'

import type * as RecordKey from './record-key.ts'

/**
 * The property a keyed value answers under. Registered (`Symbol.for`), so two
 * copies of this module in one bundle agree on it.
 */
const symbol: unique symbol = Symbol.for('@wildflowerhealthio/importer-core/Keyed')

/**
 * A value about exactly one record of the import: the record itself, or
 * anything the importer says of that one record at a later step (its plan
 * entry, what the plan resolves it to). It answers with the key of that
 * record ({@link keyOf}), the same key at every step.
 *
 * @remarks
 * A value that holds a keyed value answers by asking it, so the key has one
 * home, the incoming record, and no step copies it. A value about several
 * records (a merge sequence, a file set) is not keyed.
 *
 * Only a class implements this, as a method on its prototype. An object
 * spread drops the prototype, so the compiler refuses a spread or a
 * hand-written literal where a keyed value is expected, and every keyed value
 * comes from its module's constructors.
 */
interface Type {
  readonly [symbol]: () => RecordKey.Type
}

/** The key of the record `keyed` is about. */
const keyOf = (keyed: Type): RecordKey.Type => keyed[symbol]()

/** Whether `value` is about one record of the import. */
const isKeyed = (value: unknown): value is Type => Predicate.hasProperty(value, symbol)

export { isKeyed, keyOf, symbol }
export type { Type }
