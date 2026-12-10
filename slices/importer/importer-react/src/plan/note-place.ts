/**
 * Where the import plan page says a file set note: decided by the note's job
 * alone, here and nowhere else.
 *
 * @packageDocumentation
 */
import { FileSetNote } from '@wildflowerhealthio/importer-fundamentals'

/**
 * Where a note is said: `aboveWriteBar`, a warning above the write bar, once
 * for every file set that carries it; `sectionLine`, a plain line in its file
 * set's section; `sectionFold`, folded at the end of its file set's section.
 */
type NotePlace = 'aboveWriteBar' | 'sectionLine' | 'sectionFold'

/** Where the page says `note`, by its job. */
const notePlaceOf = FileSetNote.match({
  ActionRequired: (): NotePlace => 'aboveWriteBar',
  AttentionNeeded: (): NotePlace => 'sectionLine',
  Routine: (): NotePlace => 'sectionFold',
})

export { notePlaceOf }
export type { NotePlace }
