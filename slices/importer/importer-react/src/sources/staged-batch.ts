/**
 * The staged batch: the files a reviewer has gathered at Choose files and
 * not yet sent to be read. Files from this device are staged as they are
 * dropped or chosen, over as many drops and dialogs as the reviewer likes;
 * uploaded source files are staged by ticking them. Continue sends every
 * file to read as one batch.
 *
 * @remarks
 * The importer screen holds it, above the picker that shows it, so it
 * outlives the picker: Cancel import comes back to the batch that was
 * read, and Import more files, after a write, starts from {@link empty}.
 * The import's machine never sees it: Continue delivers `FilesPicked` with
 * the files to read, as a pick always has.
 *
 * A file from this device no format recognises is staged too, and shown
 * in the list as not recognised, so the reviewer sees which of the files
 * they brought are left out. It is never sent, and holds no bytes.
 *
 * An uploaded source file is staged as the server's row of it. Its bytes
 * are fetched when Continue sends the batch, never while it is ticked.
 *
 * @packageDocumentation
 */
import type { FormatKind } from '@wildflowerhealthio/importer-core/formats'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Data, HashMap, Option } from 'effect'

import * as SourceFileSelection from './server-source-file-list/source-file-selection.ts'

/**
 * A file from this device, as staged: `Recognised` by the format that
 * claimed it, with its bytes, or `Unrecognised`, its name alone.
 *
 * `id` tells it from every other file staged from this device since the
 * batch was empty, two drops of the same file included: it is what Remove
 * names.
 */
type LocalFile = Data.TaggedEnum<{
  Recognised: {
    readonly id: number
    readonly file: PickedFile.NamedBytes
    /** The registered format that claimed it, which keys the registry that names it. */
    readonly format: FormatKind
  }
  Unrecognised: { readonly id: number; readonly fileName: string }
}>

const LocalFile = Data.taggedEnum<LocalFile>()

/** A file from this device before it is staged: a {@link LocalFile} with no id yet. */
type LocalFileToStage =
  | Omit<Data.TaggedEnum.Value<LocalFile, 'Recognised'>, 'id'>
  | Omit<Data.TaggedEnum.Value<LocalFile, 'Unrecognised'>, 'id'>

/** The staged batch. */
interface Type {
  /** The files from this device, in the order they were staged. */
  readonly localFiles: readonly LocalFile[]
  /** How many files from this device were ever staged in this batch: the next one's id. */
  readonly localFilesEverStaged: number
  /** The uploaded source files ticked. */
  readonly serverFiles: SourceFileSelection.Type
}

/** Nothing staged. */
const empty: Type = {
  localFiles: [],
  localFilesEverStaged: 0,
  serverFiles: SourceFileSelection.empty,
}

/** `batch` with `files` staged after the files from this device it already holds. */
const withLocalFiles = (batch: Type, files: readonly LocalFileToStage[]): Type => ({
  ...batch,
  localFiles: [
    ...batch.localFiles,
    ...files.map((file, index): LocalFile => ({ ...file, id: batch.localFilesEverStaged + index })),
  ],
  localFilesEverStaged: batch.localFilesEverStaged + files.length,
})

/** `batch` without the file from this device under `id`. */
const withoutLocalFile = (batch: Type, id: number): Type => ({
  ...batch,
  localFiles: batch.localFiles.filter((file) => file.id !== id),
})

/** `batch` with `serverFiles` as the uploaded source files ticked. */
const withServerFiles = (batch: Type, serverFiles: SourceFileSelection.Type): Type => ({
  ...batch,
  serverFiles,
})

/** The files from this device Continue sends: the recognised ones, in the order staged. */
const localFilesToRead = (batch: Type): readonly PickedFile.NamedBytes[] =>
  Arr.filterMap(
    batch.localFiles,
    LocalFile.$match({
      Recognised: ({ file }) => Option.some(file),
      Unrecognised: () => Option.none(),
    })
  )

/** How many files Continue sends: "Continue with 3 files". None disables it. */
const countToRead = (batch: Type): number =>
  localFilesToRead(batch).length + HashMap.size(batch.serverFiles)

export {
  countToRead,
  empty,
  LocalFile,
  localFilesToRead,
  withLocalFiles,
  withoutLocalFile,
  withServerFiles,
}
export type { LocalFileToStage, Type }
