/**
 * A kept record: a server record an import merges its records into, with
 * those merges in the order they are made.
 *
 * @packageDocumentation
 */
import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import type { HashSet } from 'effect'

import { mergedOf } from './kept-record-as-merged.ts'

/**
 * One merge into the kept record: the resource merged in, the top-level
 * fields taken from it, and whether that resource is the reviewer's edit,
 * which replaces the kept record's content whole.
 *
 * @remarks
 * A merge is an incoming record going into a record that is kept. The kept record keeps its id and gains the incoming record's
 * identifiers whatever is taken; its content changes only by the fields
 * taken, or by an edit.
 */
interface Merge {
  readonly resourceMergedIn: FhirResource
  readonly fieldsTaken: HashSet.HashSet<string>
  readonly isEdit: boolean
}

/** A kept record beside the merges into it, in the order they are made. */
interface Type {
  readonly kept: FhirResourceWithId
  readonly merges: readonly Merge[]
}

/** `kept` beside `merges`, the merges into it in the order they are made. */
const make = (kept: FhirResourceWithId, merges: readonly Merge[]): Type => ({ kept, merges })

/** `keptRecord` with `merge` made after its merges. */
const withMerge = (keptRecord: Type, merge: Merge): Type => ({
  ...keptRecord,
  merges: [...keptRecord.merges, merge],
})

/**
 * The kept record once its merges are made, under its own id: the last
 * edit's fields, else its own, with the taken fields of each merge after
 * that laid over them in order, later ones winning
 * (`withTakenFields`), and its identifiers joined with every qualified
 * identifier a resource merged in carries that it lacks. The kept record
 * itself when no merge is an edit, takes a field or adds an identifier.
 *
 * @throws When the result does not decode as a stored resource. It is built
 *   from decoded resources of one type, so that is a defect.
 *
 * @remarks
 * The same kept resource with merges of the same resources, taking the
 * same fields and edits alike, gives the same object.
 */
const asMerged = (keptRecord: Type): FhirResourceWithId => mergedOf(keptRecord).resource

export { asMerged, make, withMerge }
export type { Merge, Type }
