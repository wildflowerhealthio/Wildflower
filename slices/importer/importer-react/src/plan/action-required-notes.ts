/**
 * Action-required notes: the notes of a batch whose job is `ActionRequired`,
 * each once, beside every file set that carries it, for the warnings above
 * the write bar.
 *
 * @packageDocumentation
 */
import type { BatchCopies, FileSetOrigin } from '@wildflowerhealthio/importer-core/domain'
import type { FormatKind } from '@wildflowerhealthio/importer-core/formats'
import { FileSetNote } from '@wildflowerhealthio/importer-fundamentals'
import { type Array as Arr, Equal } from 'effect'

/** A file set a note is on: the registered format that read it, and its origin. */
interface NotedFileSet {
  readonly format: FormatKind
  readonly origin: FileSetOrigin.Type
}

/** One action-required note, and every file set whose decode left it. */
interface ActionRequiredNote {
  readonly note: FileSetNote.Type
  readonly fileSets: Arr.NonEmptyReadonlyArray<NotedFileSet>
}

/** Whether a noted file set carries `note`, equal as a value. */
const isNoteOf =
  (note: FileSetNote.Type) =>
  (noted: { readonly note: FileSetNote.Type }): boolean =>
    Equal.equals(noted.note, note)

/**
 * The action-required notes of `batchCopies`, notes equal as values
 * (`Equal`) once, each beside the file sets that carry it.
 *
 * @remarks
 * Two file sets can carry one note, as both sets DICOM reads apart under one
 * StudyInstanceUID do, so it is said once. The notes come in the order each
 * is first met (formats in batch order, each format's file sets in order),
 * and a note's file sets in that same order. Nothing reads a note's text.
 */
const actionRequiredNotesOf = (batchCopies: BatchCopies): readonly ActionRequiredNote[] => {
  const noted = batchCopies.formats.flatMap(({ format, notes }) =>
    notes.flatMap(({ origin, notes: fileSetNotes }) =>
      fileSetNotes
        .filter(FileSetNote.is('ActionRequired'))
        .map((note) => ({ note, fileSet: { format, origin } }))
    )
  )
  // A note's first file set is where it is first met; the rest follow it.
  return noted.flatMap(({ note, fileSet }, index) =>
    noted.findIndex(isNoteOf(note)) === index
      ? [
          {
            note,
            fileSets: [
              fileSet,
              ...noted
                .slice(index + 1)
                .filter(isNoteOf(note))
                .map((each) => each.fileSet),
            ],
          },
        ]
      : []
  )
}

export { actionRequiredNotesOf }
export type { ActionRequiredNote, NotedFileSet }
