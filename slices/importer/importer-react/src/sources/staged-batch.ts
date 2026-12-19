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
 * A file is the same file as another when their contents are, whatever
 * their names: the same file chosen twice, a copy of it under another
 * name, or a file from this device and an uploaded source file of the same
 * bytes. One is read at most once. A drop, a dialog or a tick that brings
 * a file already staged to be read, or two of one file, stages the first
 * and skips the rest, and the batch holds the files it skipped until its
 * next change. Two copies of one file would be read as two file sets whose
 * records share their provisional ids, and a choice made on one copy's
 * record could land on the other's.
 *
 * An unrecognised file is never read, so it skips only itself brought
 * again under its own name: recognition depends on the name as well as the
 * bytes, and a copy under a name a format recognises (`IM0001.dcm` beside
 * `IM0001`) is staged beside it. An unrecognised file is skipped when a
 * file of its contents is staged to be read, or when it is staged already.
 *
 * An uploaded source file is staged as the server's row of it. Its bytes
 * are fetched when Continue sends the batch, never while it is ticked, so
 * it is known by the hash its row carries; a row that carries none is
 * staged, and the read sets aside a pick that is the same file as an
 * earlier one (`importer-core`'s `claimPicks`).
 *
 * @packageDocumentation
 */
import type { FormatKind } from '@wildflowerhealthio/importer-core/formats'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Data, Option } from 'effect'

import type { SourceFileRow } from '../queries/source-files.ts'
import * as SourceFileSelection from './server-source-file-list/source-file-selection.ts'

/**
 * A file from this device, identified: claimed by a format, with its bytes,
 * or by none, its name alone. Either way with its `contentHash`, the base64
 * SHA-256 of its bytes, the digest a source file's `Attachment.hash`
 * carries: two files with one `contentHash` are the same file.
 */
type LocalFile = Data.TaggedEnum<{
  Recognised: {
    readonly file: PickedFile.NamedBytes
    /** The registered format that claimed it, which keys the registry that names it. */
    readonly format: FormatKind
    readonly contentHash: string
  }
  Unrecognised: { readonly fileName: string; readonly contentHash: string }
}>

const LocalFile = Data.taggedEnum<LocalFile>()

/** The name of a file from this device, as the reviewer's device named it. */
const fileNameOf = (localFile: LocalFile): string =>
  LocalFile.$match(localFile, {
    Recognised: ({ file }) => file.fileName,
    Unrecognised: ({ fileName }) => fileName,
  })

/**
 * A file from this device in the batch; `id` is what Remove names.
 *
 * @remarks
 * `id` tells it from every other file staged from this device since the
 * batch was empty, a file staged again after its Remove included.
 */
interface StagedLocalFile {
  readonly id: number
  readonly localFile: LocalFile
}

/** A file a drop, dialog or tick skipped: one from this device, or an uploaded source file's row. */
type SkippedFile = Data.TaggedEnum<{
  Local: { readonly localFile: LocalFile }
  Server: { readonly row: SourceFileRow }
}>

const SkippedFile = Data.taggedEnum<SkippedFile>()

/** The staged batch. */
interface Type {
  /** The files from this device, in the order they were staged. */
  readonly localFiles: readonly StagedLocalFile[]
  /** How many files from this device were ever staged in this batch: the next one's id. */
  readonly localFilesEverStaged: number
  /** The uploaded source files ticked. */
  readonly serverFiles: SourceFileSelection.Type
  /**
   * The files the latest drop, dialog or tick skipped, in the order it gave
   * them: each the same file as one already staged, or as one before it in
   * that drop, dialog or tick. Empty after a Remove.
   */
  readonly skippedDuplicateFiles: readonly SkippedFile[]
}

/** Nothing staged. */
const empty: Type = {
  localFiles: [],
  localFilesEverStaged: 0,
  serverFiles: SourceFileSelection.empty,
  skippedDuplicateFiles: [],
}

/**
 * Whether `batch` stages a file of `contentHash` to be read: a recognised
 * file from this device, or a ticked row that carries the hash.
 */
const readsContent = ({ localFiles, serverFiles }: Type, contentHash: string): boolean =>
  localFiles.some(
    ({ localFile }) =>
      LocalFile.$is('Recognised')(localFile) && localFile.contentHash === contentHash
  ) || serverFiles.some((row) => Option.contains(row.contentHash, contentHash))

/**
 * Whether `batch` stages `candidate` already, under its own name. Only an
 * unrecognised file can be: one a format recognises is read, and
 * {@link readsContent} finds it first.
 */
const stagesUnderItsName = ({ localFiles }: Type, candidate: LocalFile): boolean =>
  localFiles.some(
    ({ localFile }) =>
      localFile.contentHash === candidate.contentHash &&
      fileNameOf(localFile) === fileNameOf(candidate)
  )

/** `batch` holding `skippedFile` after the files it skipped before. */
const withSkippedFile = (batch: Type, skippedFile: SkippedFile): Type => ({
  ...batch,
  skippedDuplicateFiles: [...batch.skippedDuplicateFiles, skippedFile],
})

/**
 * `batch` with `localFile` staged after the files from this device it
 * holds; or skipped, and held, when `batch` reads a file of its contents
 * or stages it already under its name.
 */
const withLocalFile = (batch: Type, localFile: LocalFile): Type =>
  readsContent(batch, localFile.contentHash) || stagesUnderItsName(batch, localFile)
    ? withSkippedFile(batch, SkippedFile.Local({ localFile }))
    : {
        ...batch,
        localFiles: [...batch.localFiles, { id: batch.localFilesEverStaged, localFile }],
        localFilesEverStaged: batch.localFilesEverStaged + 1,
      }

/**
 * `batch` after a drop or dialog brings `files`: each staged or skipped in
 * turn, so a file is a duplicate of one earlier in `files` just as it is
 * of one staged before them.
 */
const withLocalFiles = (batch: Type, files: readonly LocalFile[]): Type =>
  Arr.reduce(files, { ...batch, skippedDuplicateFiles: [] }, withLocalFile)

/** `batch` without the file from this device under `id`. */
const withoutLocalFile = (batch: Type, id: number): Type => ({
  ...batch,
  localFiles: batch.localFiles.filter((stagedFile) => stagedFile.id !== id),
  skippedDuplicateFiles: [],
})

/**
 * `batch` with `row` ticked; or left unticked, and held, when `batch`
 * reads a file of its contents. A row that carries no hash is ticked.
 */
const withTickedRow = (batch: Type, row: SourceFileRow): Type =>
  Option.exists(row.contentHash, (contentHash) => readsContent(batch, contentHash))
    ? withSkippedFile(batch, SkippedFile.Server({ row }))
    : { ...batch, serverFiles: [...batch.serverFiles, row] }

/**
 * `batch` with `serverFiles` as the uploaded source files ticked, in the
 * order given: the rows still ticked, and each row newly ticked, ticked or
 * skipped in turn.
 */
const withServerFiles = (batch: Type, serverFiles: SourceFileSelection.Type): Type => {
  const [newlyTicked, stillTicked] = Arr.partition(serverFiles, (row) =>
    SourceFileSelection.isSelected(batch.serverFiles, row.id)
  )
  const ticked = Arr.reduce(
    newlyTicked,
    { ...batch, serverFiles: stillTicked, skippedDuplicateFiles: [] },
    withTickedRow
  )
  return {
    ...ticked,
    serverFiles: serverFiles.filter((row) =>
      SourceFileSelection.isSelected(ticked.serverFiles, row.id)
    ),
  }
}

/** The files from this device Continue sends: the recognised ones, in the order staged. */
const localFilesToRead = (batch: Type): readonly PickedFile.NamedBytes[] =>
  Arr.filterMap(batch.localFiles, ({ localFile }) =>
    LocalFile.$match(localFile, {
      Recognised: ({ file }) => Option.some(file),
      Unrecognised: () => Option.none(),
    })
  )

/** How many files Continue sends: "Continue with 3 files". None disables it. */
const countToRead = (batch: Type): number =>
  localFilesToRead(batch).length + batch.serverFiles.length

export {
  countToRead,
  empty,
  fileNameOf,
  LocalFile,
  localFilesToRead,
  SkippedFile,
  withLocalFiles,
  withoutLocalFile,
  withServerFiles,
}
export type { StagedLocalFile, Type }
