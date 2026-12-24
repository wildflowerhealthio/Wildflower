/**
 * Sources text: every word Choose files shows, the import file picker's and
 * its staged batch's, and the server source file list's, with its preview's.
 *
 * @packageDocumentation
 */
import { PlanningFailure } from '@wildflowerhealthio/importer-core/planning'
import { sentenceJoin } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'

import {
  CANCEL_IMPORT_LABEL as PLAN_CANCEL_IMPORT_LABEL,
  NOT_RECOGNISED_LINE as PLAN_NOT_RECOGNISED_LINE,
} from '../plan/wording/plan-text.ts'
import type { SourceFileRow } from '../queries/source-files.ts'

/** The name of the import file picker's section, for a screen reader. */
const FILE_SOURCE_LABEL = 'File source'

/** The drop zone's words: it is also the button that opens the file dialog. */
const DROP_ZONE_LABEL = 'Choose files, or drop them here'

/** The name of the hidden file input the drop zone and Choose files open. */
const FILE_INPUT_LABEL = 'Import file'

/** The name of the hidden directory input Choose a folder opens. */
const FOLDER_INPUT_LABEL = 'Import folder'

/** The button that opens the folder dialog. */
const CHOOSE_FOLDER_LABEL = 'Choose a folder'

/** The line under the drop zone naming what the importer reads. */
const SUPPORTED_FORMATS_LINE = 'Reads .har captures, LifeLabs .pdf reports and DICOM .dcm files.'

/** The heading of the files staged from this device. */
const LOCAL_FILES_HEADING = 'From this device'

/** The line of a staged file no format recognises: the plan's words for such a file. */
const NOT_RECOGNISED_LINE = PLAN_NOT_RECOGNISED_LINE

/** A staged file's Remove action. */
const REMOVE_LABEL = 'Remove'

/** The name of a staged file's Remove action, for a screen reader. */
const removeFileLabel = (fileName: string): string => `Remove ${fileName}`

/** Continue, naming how many files it sends to be read. */
const continueLabel = (count: number): string =>
  `Continue with ${count} ${count === 1 ? 'file' : 'files'}`

/** The action that leaves the read of the batch, the files chosen still there: the plan's words for leaving it. */
const CANCEL_IMPORT_LABEL = PLAN_CANCEL_IMPORT_LABEL

/** Continue while it would send nothing, so it is disabled. */
const NOTHING_TO_CONTINUE_LABEL = 'Choose files to continue'

/** Continue while the ticked source files are fetched and the batch is read. */
const READING_LABEL = 'Reading…'

/**
 * Said when the batch Continue sent could not be read, or could not be
 * planned against the existing records, by why (`failure`):
 *
 * - The files could not be read (`FilesNotRead`).
 * - Reading them on this device outlasted its time limit
 *   (`ReadingTimedOut`).
 * - Their records could not be matched against the server
 *   (`MatchingFailed`): it refused, did not answer, or answered with what
 *   this app cannot read.
 * - The server did not answer the searches in time (`MatchingTimedOut`).
 * - A search has more matches than this app can ask the server for
 *   (`MatchesOutOfReach`), which sending the same files again does not
 *   change.
 * - The server holds a record this app cannot read
 *   (`StoredRecordUnreadable`), named by its type and id, which may be a
 *   record of the same person or thing as one of the files' records.
 */
const readFailedMessage: (failure: PlanningFailure.Type) => string = PlanningFailure.match({
  FilesNotRead: () => 'These files could not be read. Nothing was imported.',
  ReadingTimedOut: () => 'These files took too long to read on this device. Nothing was imported.',
  MatchingFailed: () =>
    "These files' records could not be matched against the server. Nothing was imported.",
  MatchingTimedOut: () =>
    "The server did not answer in time, so these files' records could not be matched against it. Nothing was imported.",
  MatchesOutOfReach: () =>
    "The server found more records than this app can read from it, so these files' records could not be matched against it. Nothing was imported. Continuing again with the same files will fail the same way.",
  StoredRecordUnreadable: ({ storedLiteral }) =>
    `The server holds a record this app cannot read, ${storedLiteral}, so these files' records could not be matched against it. Nothing was imported. Correct that record on the server, then continue again.`,
})

/**
 * Said when a drop or a dialog brought files already added, by the names
 * it brought them under: each was skipped.
 */
const skippedDuplicatesMessage = (fileNames: readonly string[]): string =>
  fileNames.length === 1
    ? `Skipped ${sentenceJoin(fileNames)}: the same file is already added.`
    : `Skipped ${sentenceJoin(fileNames)}: the same files are already added.`

/** The server source file list's heading. */
const SERVER_SOURCE_FILES_HEADING = 'Uploaded source files on the FHIR server'

/** How a row whose stored resource states no instant reads. */
const UNDATED_LABEL = 'Upload date unknown'

/** How a source file with no title reads. */
const UNTITLED_LABEL = 'Untitled source file'

/** The name an uploaded source file's row is shown under: its title, else {@link UNTITLED_LABEL}. */
const rowFileNameOf = ({ title }: SourceFileRow): string =>
  Option.getOrElse(title, () => UNTITLED_LABEL)

/** What shows when a chosen or previewed source file cannot be read back. */
const SERVER_READ_ERROR = 'That source file could not be read from the server.'

/** What shows when the list itself cannot be loaded. */
const LIST_LOAD_ERROR = 'The uploaded source files could not be loaded.'

/** What shows while the list's first page loads. */
const LIST_LOADING = 'Loading uploaded source files…'

/** What shows when the server holds no source files. */
const LIST_EMPTY = 'No source files have been uploaded to the FHIR server.'

/** What shows while the list's next page loads. */
const LOADING_MORE = 'Loading more…'

/** The name of a row's selection control. */
const selectRowLabel = (title: string): string => `Select ${title}`

/** The name of a row's Preview button. */
const previewRowLabel = (title: string): string => `Preview ${title}`

/** A row's Preview button. */
const PREVIEW_LABEL = 'Preview'

/**
 * The line naming the resource a source file is one source of, by its
 * reference's `display`. A reference with none names it by kind: the one
 * resource a source file is a source of is an imaging study.
 */
const sourceOfLine = (relatedDisplay: Option.Option<string>): string =>
  `source of ${Option.getOrElse(relatedDisplay, () => 'an imaging study')}`

/** The action that takes the selection, when the host takes exactly one file. */
const USE_AS_SOURCE_LABEL = 'Use as source'

/** The action that takes the selection, when the host takes several files. */
const USE_SELECTED_AS_SOURCE_LABEL = 'Use selected as source'

/** The preview dialog's title. */
const PREVIEW_DIALOG_TITLE = 'Preview source file'

/** What the preview shows while the source file loads. */
const PREVIEW_LOADING = 'Loading source file…'

/** The preview's link to the source file's raw bytes. */
const DOWNLOAD_RAW_LABEL = 'Download raw'

/** The preview's close button. */
const CLOSE_LABEL = 'Close'

/** The title of the frame a PDF previews in. */
const pdfFrameTitle = (fileName: string): string => `Preview of ${fileName}`

/** What a browser that cannot show a PDF shows inside its frame. */
const PDF_FALLBACK = 'Your browser cannot display this PDF. Use "Download raw" to save it.'

/** MiB with one decimal. */
const mibText = (sizeBytes: number): string => `${(sizeBytes / (1024 * 1024)).toFixed(1)} MiB`

/** What shows in place of a JSON source file too large to show inline. */
const tooLargeToPreviewNotice = (sizeBytes: number): string =>
  `This source file is ${mibText(sizeBytes)} — too large to preview inline. Use "Download raw" to inspect its contents.`

/** What shows in place of a binary source file. */
const binaryFileNotice = (sizeBytes: number): string =>
  `Binary file (${mibText(sizeBytes)}). Use "Download raw" to inspect its contents.`

export {
  binaryFileNotice,
  CANCEL_IMPORT_LABEL,
  CHOOSE_FOLDER_LABEL,
  CLOSE_LABEL,
  continueLabel,
  DOWNLOAD_RAW_LABEL,
  DROP_ZONE_LABEL,
  FILE_INPUT_LABEL,
  FILE_SOURCE_LABEL,
  FOLDER_INPUT_LABEL,
  LIST_EMPTY,
  LIST_LOAD_ERROR,
  LIST_LOADING,
  LOADING_MORE,
  LOCAL_FILES_HEADING,
  NOT_RECOGNISED_LINE,
  NOTHING_TO_CONTINUE_LABEL,
  PDF_FALLBACK,
  pdfFrameTitle,
  PREVIEW_DIALOG_TITLE,
  PREVIEW_LABEL,
  PREVIEW_LOADING,
  previewRowLabel,
  READING_LABEL,
  readFailedMessage,
  REMOVE_LABEL,
  removeFileLabel,
  rowFileNameOf,
  selectRowLabel,
  SERVER_READ_ERROR,
  SERVER_SOURCE_FILES_HEADING,
  skippedDuplicatesMessage,
  sourceOfLine,
  SUPPORTED_FORMATS_LINE,
  tooLargeToPreviewNotice,
  UNDATED_LABEL,
  UNTITLED_LABEL,
  USE_AS_SOURCE_LABEL,
  USE_SELECTED_AS_SOURCE_LABEL,
}
