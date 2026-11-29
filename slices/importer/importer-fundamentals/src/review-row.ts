/**
 * A review row: one record of a file set as the import stage addresses,
 * titles and places it.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'

/**
 * One record of a file set, as the import stage holds it: the `reviewKey` its
 * copy is keyed by in the import plan (`PlacedResource`), the `title` the plan
 * shows it under, whether it is a placeholder, and the record, with an id to be
 * written under.
 *
 * @remarks
 * `isPlaceholder`: the import built the record from a reference to a record no
 * file of its set holds (`DecodedFileSet.placedRecordsOf`), so it says only
 * what that reference said of it. Every other row is a record as a source
 * holds it: read out of a picked file, or, beside the files, a set's source
 * file.
 */
interface Type {
  readonly reviewKey: string
  readonly title: string
  readonly isPlaceholder: boolean
  readonly resource: FhirResourceWithId
}

export type { Type }
