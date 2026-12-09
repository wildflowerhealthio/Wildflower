import type { FormatDetector, PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { walkthroughAnchor } from '@wildflowerhealthio/walkthrough-core'
import { Array as Arr, Effect, Option } from 'effect'
import {
  type ChangeEvent,
  type DragEvent,
  type JSX,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react'

import { ImporterWalkthroughAnchor } from '../../walkthrough-anchors.ts'
import { ServerSourceFileList } from '../server-source-file-list/server-source-file-list.tsx'
import {
  CHOOSE_FILES_LABEL,
  CHOOSE_FOLDER_LABEL,
  DROP_ZONE_LABEL,
  FILE_INPUT_LABEL,
  FILE_SOURCE_LABEL,
  FOLDER_INPUT_LABEL,
} from '../sources-text.ts'
import {
  acceptLocalFile,
  type ReadableFile,
  type RejectedFile,
  rejectionNoticeFromPick,
} from './local-file.ts'
import styles from './import-file-picker.module.css'

/**
 * The one control that turns any of four sources into named bytes: a file
 * dropped on the zone, files chosen through the OS dialog, a whole folder, or
 * uploaded source files on the device's own FHIR server.
 *
 * @remarks
 * Drop is an enhancement, not the only path: the zone is itself a button that
 * opens the file picker, so the whole surface is reachable by keyboard and
 * named for a screen reader. The picker also offers a **folder**: a DICOM
 * study arrives as a directory of hundreds of `.dcm` files, and selecting
 * them by hand is the kind of thing a folder pick exists for. It is the same
 * path: the files a folder yields go through the same detectors, and the ones
 * no format claims are reported by name exactly as a file pick's are. A local
 * file, dropped or chosen, is identified against the registered formats'
 * detectors at the picker, so a file no format claims is rejected *here*, next
 * to the control the user just used, rather than surfacing downstream. The
 * server picks come from {@link ServerSourceFileList}, which lists every
 * registered format's uploaded source files and fetches the chosen ones back
 * through that format's source-file codec; each resulting pick carries the
 * source file's own reference so a later step links provenance without
 * re-uploading the bytes.
 *
 * Presentation and interaction only. Nothing here parses HAR or opens a PDF:
 * both are the format's `decode`'s, one step downstream.
 *
 * @packageDocumentation
 */

/** Props for {@link ImportFilePicker}. */
interface ImportFilePickerProps {
  /**
   * The registered formats' detectors, in registry priority order. Each
   * dropped or chosen file is identified against them at the picker; the
   * first detector that claims the file wins. Detection is all the picker
   * needs: it never reaches a format's `decode`, which is why this is a
   * `FormatDetector.Type` rather than a whole `FileImporter`.
   */
  readonly detectors: readonly FormatDetector.Type[]
  /**
   * Called with the chosen files once a source resolves to at least one.
   *
   * @remarks
   * Picking is always a batch (the OS dialog allows several files, a drop can
   * carry many, a folder carries a whole study, and the server list hands on
   * every row that was selected), so this takes a list, previewed and
   * confirmed together, and a local pick is never trimmed. Fires only when at
   * least one file was accepted; a re-pick replaces the previous batch. The
   * picker holds no selection of its own; the caller owns what happens next.
   */
  readonly onPick: (picks: readonly PickedFile.NamedBytes[]) => void
}

/**
 * A file input turned into a directory input from its first paint.
 *
 * @remarks
 * Through a ref, because `webkitdirectory` is not an attribute React's
 * `InputHTMLAttributes` declares: as a prop it would need a cast around the
 * whole element.
 */
const useDirectoryInput = (): RefObject<HTMLInputElement | null> => {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    ref.current?.setAttribute('webkitdirectory', '')
  }, [])
  return ref
}

/**
 * The picker: a drop-and-pick zone, the file and folder inputs it opens, what
 * a pick rejected, and the server source file list.
 *
 * @remarks
 * Every picked file is identified against `detectors` at once, and the
 * outcomes are split (`Array.separate`): the accepted files are handed on as
 * one batch, nothing trimmed, and the rejected ones reported
 * (`rejectionNoticeFromPick`). A server pick clears what a local pick
 * rejected.
 */
const ImportFilePicker = ({ detectors, onPick }: ImportFilePickerProps): JSX.Element => {
  const fileInput = useRef<HTMLInputElement>(null)
  const folderInput = useDirectoryInput()
  const [rejectionNotice, setRejectionNotice] = useState<Option.Option<string>>(Option.none())
  const [isDragActive, setDragActive] = useState(false)
  const acceptFiles = (files: readonly ReadableFile[]): Promise<void> =>
    Effect.runPromise(
      Effect.forEach(
        files,
        (file) =>
          acceptLocalFile(detectors, file).pipe(
            Effect.mapError((message): RejectedFile => ({ name: file.name, message })),
            Effect.either
          ),
        { concurrency: 'unbounded' }
      ).pipe(
        Effect.map((results) => {
          const [rejected, accepted] = Arr.separate(results)
          setRejectionNotice(rejectionNoticeFromPick(rejected, accepted.length))
          if (accepted.length > 0) onPick(accepted)
        })
      )
    )
  const handleOpenFileDialog = (): void => fileInput.current?.click()
  const handleOpenFolderDialog = (): void => folderInput.current?.click()
  const handleInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = Array.from(event.target.files ?? [])
    // Reset the input, so choosing the same file twice in a row still
    // fires a change: the browser suppresses it otherwise.
    event.target.value = ''
    if (files.length > 0) void acceptFiles(files)
  }
  const handleDrop = (event: DragEvent<HTMLButtonElement>): void => {
    event.preventDefault()
    setDragActive(false)
    const files = Array.from(event.dataTransfer.files)
    if (files.length > 0) void acceptFiles(files)
  }
  const handleDragOver = (event: DragEvent<HTMLButtonElement>): void => {
    event.preventDefault()
    setDragActive(true)
  }
  const handleDragLeave = (): void => {
    setDragActive(false)
  }
  const handleServerPick = (picked: readonly PickedFile.NamedBytes[]): void => {
    setRejectionNotice(Option.none())
    onPick(picked)
  }
  return (
    <section aria-label={FILE_SOURCE_LABEL} className={styles['import-file-picker']}>
      <button
        type="button"
        className={cn(
          styles['import-file-picker__drop-zone'],
          isDragActive ? styles['import-file-picker__drop-zone--active'] : null
        )}
        onClick={handleOpenFileDialog}
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        {...walkthroughAnchor(ImporterWalkthroughAnchor.dropZone)}
      >
        {DROP_ZONE_LABEL}
      </button>
      <input
        ref={fileInput}
        type="file"
        aria-label={FILE_INPUT_LABEL}
        multiple
        className={styles['import-file-picker__file-input']}
        onChange={handleInputChange}
      />
      <button
        type="button"
        className={styles['import-file-picker__choose']}
        onClick={handleOpenFileDialog}
      >
        {CHOOSE_FILES_LABEL}
      </button>
      <button
        type="button"
        className={styles['import-file-picker__choose']}
        onClick={handleOpenFolderDialog}
        {...walkthroughAnchor(ImporterWalkthroughAnchor.chooseFolder)}
      >
        {CHOOSE_FOLDER_LABEL}
      </button>
      <input
        ref={folderInput}
        type="file"
        aria-label={FOLDER_INPUT_LABEL}
        multiple
        className={styles['import-file-picker__file-input']}
        onChange={handleInputChange}
      />
      {rejectionNotice.pipe(
        Option.map((notice) => (
          <p key="rejection" role="alert" className={styles['import-file-picker__rejection']}>
            {notice}
          </p>
        )),
        Option.getOrNull
      )}
      <ServerSourceFileList onPick={handleServerPick} />
    </section>
  )
}

export { ImportFilePicker }
export type { ImportFilePickerProps }
