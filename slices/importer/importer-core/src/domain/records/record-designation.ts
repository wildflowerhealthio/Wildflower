/**
 * Record designation: what it means for a value to hold the stable handle
 * one record of the import is called by when its content gives no name.
 *
 * @packageDocumentation
 */

/**
 * The property a value answers with its record's designation under.
 * Registered (`Symbol.for`), so two copies of this module in one bundle agree
 * on it.
 */
const symbol: unique symbol = Symbol.for('@wildflowerhealthio/importer-core/RecordDesignation')

/**
 * A value that holds the designation of one record: the handle Place gave
 * the record, the same on every read of the same files. It is `<Type>/<id>`
 * for a record with a derived id, `<Type> (<importer-assigned key>)` for one
 * with a minted id, and the file name for a source file
 * (`FileSetRecord.fromRecordWithProvisionalId`, `fromSourceFile`).
 *
 * @remarks
 * A file-set record answers with its own `designation`. An incoming record answers
 * with that of the file-set record that prevails among its file-set records. A value
 * that holds one of those (a plan entry, a resolved record) answers by
 * asking it.
 *
 * This is never the name a person would know the record by: a patient's
 * name or a report's summary is read off a resource at a moment
 * (`RowText.rowTitleOf` in `importer-react`), a server resource as much as
 * an incoming one, and falls back to the designation only when the resource
 * says nothing.
 *
 * Only a class implements this, as a method on its prototype
 * (`RecordKeyed.Type` says why).
 */
interface Type {
  readonly [symbol]: () => string
}

/** The designation of `holder`'s record. */
const designationOf = (holder: Type): string => holder[symbol]()

export { designationOf, symbol }
export type { Type }
