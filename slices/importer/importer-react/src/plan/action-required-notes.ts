/**
 * Action-required notes: the `ActionRequired` notes of a batch, said above
 * the write bar, each once, beside every file set that carries it.
 *
 * @packageDocumentation
 */
import type { BatchCopies, FileSetOrigin } from '@wildflowerhealthio/importer-core/domain'
import { FileSetNote } from '@wildflowerhealthio/importer-fundamentals'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr } from 'effect'

/** One action-required note, and every file set whose decode left it. */
interface ActionRequiredNote {
  readonly note: FileSetNote.Type
  readonly fileSets: Arr.NonEmptyReadonlyArray<FileSetOrigin.Type>
}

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
const actionRequiredNotesOf = (batchCopies: BatchCopies): readonly ActionRequiredNote[] =>
  groupInOrder(
    batchCopies.formats.flatMap(({ notes }) =>
      notes.flatMap(({ origin, notes: fileSetNotes }) =>
        fileSetNotes
          .filter(FileSetNote.is('ActionRequired'))
          .map((note) => ({ note, fileSet: origin }))
      )
    ),
    ({ note }) => note
  ).map(({ key, items }) => ({ note: key, fileSets: Arr.map(items, ({ fileSet }) => fileSet) }))

export { actionRequiredNotesOf }
export type { ActionRequiredNote }
