/**
 * Sources text: every word the import's file sources show, the import file
 * picker's and the server source file list's, with its preview's.
 *
 * @packageDocumentation
 */

/** The name of the import file picker's section, for a screen reader. */
const FILE_SOURCE_LABEL = 'File source'

/** The drop zone's words: it is also the button that opens the file dialog. */
const DROP_ZONE_LABEL = 'Choose files, or drop them here'

/** The name of the hidden file input the drop zone and Choose files open. */
const FILE_INPUT_LABEL = 'Import file'

/** The name of the hidden directory input Choose a folder opens. */
const FOLDER_INPUT_LABEL = 'Import folder'

/** The button that opens the file dialog. */
const CHOOSE_FILES_LABEL = 'Choose files'

/** The button that opens the folder dialog. */
const CHOOSE_FOLDER_LABEL = 'Choose a folder'

/** What a local file no registered format recognizes is rejected with. */
const REJECTION_MESSAGE =
  "That file's format is not one the importer recognizes. Pick a `.har` capture, a LifeLabs `.pdf` report, or a DICOM `.dcm` file."

/**
 * The notice for the files a batch pick rejected, naming them: in a batch,
 * which files were not recognized is the fact a reader acts on.
 */
const rejectedFilesNotice = (names: readonly string[]): string =>
  `${names.length} ${names.length === 1 ? 'file was not recognized' : 'files were not recognized'}: ${names.join(', ')}`

/** The server source file list's heading. */
const SERVER_SOURCE_FILES_HEADING = 'Uploaded source files on the FHIR server'

/** How a row whose stored resource states no instant reads. */
const UNDATED_LABEL = 'Upload date unknown'

/** How a source file with no title reads. */
const UNTITLED_LABEL = 'Untitled source file'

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

/** The line naming the resource a source file is one source of. */
const sourceOfLine = (related: string): string => `source of ${related}`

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
  CHOOSE_FILES_LABEL,
  CHOOSE_FOLDER_LABEL,
  CLOSE_LABEL,
  DOWNLOAD_RAW_LABEL,
  DROP_ZONE_LABEL,
  FILE_INPUT_LABEL,
  FILE_SOURCE_LABEL,
  FOLDER_INPUT_LABEL,
  LIST_EMPTY,
  LIST_LOAD_ERROR,
  LIST_LOADING,
  LOADING_MORE,
  PDF_FALLBACK,
  pdfFrameTitle,
  PREVIEW_DIALOG_TITLE,
  PREVIEW_LABEL,
  PREVIEW_LOADING,
  previewRowLabel,
  REJECTION_MESSAGE,
  rejectedFilesNotice,
  selectRowLabel,
  SERVER_READ_ERROR,
  SERVER_SOURCE_FILES_HEADING,
  sourceOfLine,
  tooLargeToPreviewNotice,
  UNDATED_LABEL,
  UNTITLED_LABEL,
  USE_AS_SOURCE_LABEL,
  USE_SELECTED_AS_SOURCE_LABEL,
}
