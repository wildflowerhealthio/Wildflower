/**
 * One file set's records under the ids they are written under, its rows in
 * sections beside its notes: what `DecodedFileSet.adopt` makes of a set, and
 * what the import stage hands a format's `linkSourceFile`.
 *
 * @packageDocumentation
 */
import type * as ReviewRow from './review-row.ts'
import type * as SectionedList from './sectioned-list.ts'

/**
 * One file set's rows, each record with an id to be written under, in
 * sections, beside its notes.
 *
 * @typeParam TRow - The rows: review rows, or rows carrying more beside
 *   what a review row holds (`DecodedFileSet.PlacedRow`)
 */
interface Type<TRow extends ReviewRow.Type = ReviewRow.Type> {
  readonly sectionedList: SectionedList.Type<TRow>
  readonly notes: readonly string[]
}

export type { Type }
