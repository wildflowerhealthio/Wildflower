/**
 * One file set's records under the ids they are written under, its rows in
 * sections beside its notes: what `DecodedFileSet.adopt` makes of a set, and
 * what Place hands a format's `linkSourceFile`.
 *
 * @packageDocumentation
 */
import type * as FileSetNote from './file-set-note.ts'
import type * as FileSetRow from './file-set-row.ts'
import type * as SectionedList from './sectioned-list.ts'

/**
 * One file set's rows, each record with an id to be written under, in
 * sections, beside its notes.
 *
 * @typeParam TRow - The rows: file set rows, or rows carrying more beside
 *   what a file set row holds (`DecodedFileSet.PlacedRow`)
 */
interface Type<TRow extends FileSetRow.Type = FileSetRow.Type> {
  readonly sectionedList: SectionedList.Type<TRow>
  readonly notes: readonly FileSetNote.Type[]
}

export type { Type }
