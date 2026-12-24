// oxlint-disable import/max-dependencies -- Choose files lays out its parts, each a file of its own: the staged rows, the server rows, the walkthrough anchors and the fetch Continue makes
import { useRunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { PlanningFailure } from '@wildflowerhealthio/importer-core/planning'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { afterNextPaint, cn, useValueChangeEffect } from '@wildflowerhealthio/react-kitchen-sink'
import {
  InlineSpinner,
  LinkButton,
  Notice,
  widestCountUpTo,
  widestLabel,
} from '@wildflowerhealthio/react-tundraish'
import { walkthroughAnchor } from '@wildflowerhealthio/walkthrough-core'
import { Data, Effect, Match, Option } from 'effect'
import {
  type ChangeEvent,
  type DragEvent,
  type JSX,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react'

import { fetchSourceFiles } from '../../queries/source-files.ts'
import { ImporterWalkthroughAnchor } from '../../walkthrough-anchors.ts'
import { ServerSourceFileRows } from '../server-source-file-list/server-source-file-rows.tsx'
import type * as SourceFileSelection from '../server-source-file-list/source-file-selection.ts'
import {
  CANCEL_IMPORT_LABEL,
  CHOOSE_FOLDER_LABEL,
  continueLabel,
  DROP_ZONE_LABEL,
  FILE_INPUT_LABEL,
  FILE_SOURCE_LABEL,
  FOLDER_INPUT_LABEL,
  LOCAL_FILES_HEADING,
  NOTHING_TO_CONTINUE_LABEL,
  READING_LABEL,
  readFailedMessage,
  rowFileNameOf,
  skippedDuplicatesMessage,
  SUPPORTED_FORMATS_LINE,
} from '../sources-text.ts'
import * as StagedBatch from '../staged-batch.ts'
import { identifyLocalFile, type ReadableFile } from './local-file.ts'
import { StagedLocalFileItem } from './staged-local-file-item.tsx'
import styles from './import-file-picker.module.css'

/**
 * Choose files: the staged batch, and every way to add to it. Files from
 * this device are dropped on the zone, chosen through the OS dialog the
 * zone opens, or chosen as a whole folder; uploaded source files on the FHIR server are
 * ticked. Continue sends the batch to be read, and Cancel import, while it
 * is read, leaves the read with the batch still there.
 *
 * @remarks
 * Drop is an enhancement, not the only path: the zone is itself a button that
 * opens the file dialog, so the whole surface is reachable by keyboard and
 * named for a screen reader. The picker also offers a **folder**: a DICOM
 * study arrives as a directory of hundreds of `.dcm` files, and selecting
 * them by hand is the kind of thing a folder pick exists for. Every file a
 * drop or a dialog yields is identified against the registered formats'
 * detectors and staged, a file no format claims included, which the list
 * shows as not recognised; a file already staged is skipped, and a notice
 * above the list names it. The server rows come from
 * `ServerSourceFileRows`, their selection the batch's. While Continue's
 * batch is fetched and read it stays as it was sent: the drop zone, Choose
 * a folder, each Remove and the server rows' selection are disabled, and a
 * drop stages nothing.
 *
 * Presentation and interaction only. Nothing here parses HAR or opens a PDF:
 * both are the format's `decode`'s, one step downstream.
 *
 * @packageDocumentation
 */

/**
 * Where the read of the batch Continue sent is: none asked since Choose
 * files showed (`NotAsked`), under way (`Reading`), or failed, for
 * `failure` (`Failed`).
 */
type ReadStatus = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NotAsked: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Reading: Record<never, never>
  Failed: { readonly failure: PlanningFailure.Type }
}>

const ReadStatus = Data.taggedEnum<ReadStatus>()

/** Props for {@link ImportFilePicker}. */
interface ImportFilePickerProps {
  /** The files staged. */
  readonly batch: StagedBatch.Type
  /**
   * Applies a change to the batch: files staged, removed, or ticked.
   *
   * @remarks
   * A change rather than the batch it makes, since a drop is staged once its
   * bytes are read, by when the batch may have changed.
   */
  readonly applyBatchChange: (change: (batch: StagedBatch.Type) => StagedBatch.Type) => void
  /** Where the read of the batch Continue last sent is. */
  readonly readStatus: ReadStatus
  /**
   * Called by Continue with every file the batch sends to be read: the
   * recognised files from this device, in the order staged, then the ticked
   * source files, fetched, in the order the server lists them.
   */
  readonly onContinue: (picks: readonly PickedFile.NamedBytes[]) => void
  /** Called by Cancel import, shown while the batch is read: leave the read, the batch kept. */
  readonly onCancelImport: () => void
}

/** The name a skipped file is shown under: a file from this device by its own, a row as the server list shows it. */
const skippedFileNameOf = StagedBatch.SkippedFile.$match({
  Local: ({ localFile }) => StagedBatch.fileNameOf(localFile),
  Server: ({ row }) => rowFileNameOf(row),
})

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
 * The picker: the drop zone and the dialog it opens, Choose a folder and
 * its dialog, the read failure, the files the latest drop, dialog or tick
 * skipped, the files staged from this device, the server source file rows,
 * and Continue, with Cancel import before it while the batch is read.
 *
 * @remarks
 * Continue fetches the ticked source files, then, once it is painted busy
 * (`afterNextPaint`), sends them with the recognised files from this device
 * as one batch (`onContinue`): the read's first stretch holds the page. It is busy
 * while it fetches and while the batch is read, and does nothing then,
 * marked unavailable (`aria-disabled`) rather than disabled so it keeps
 * focus through a fetch or read that fails; it is disabled while the batch
 * would send nothing. A fetch that fails keeps the batch, and the server
 * rows say so.
 *
 * A file's Remove takes itself away, so focus moves to the Remove now in
 * its place, else the one before it, else, once the list is gone, the drop
 * zone.
 *
 * Cancel import (`onCancelImport`) is the way out of a read that does not
 * answer. It takes itself away, as the read status goes back to
 * `NotAsked`, so focus moves to Continue, which sends the batch again.
 */
const ImportFilePicker = ({
  batch,
  applyBatchChange,
  readStatus,
  onContinue,
  onCancelImport,
}: ImportFilePickerProps): JSX.Element => {
  const runSmart = useRunSmart()
  const fileInput = useRef<HTMLInputElement>(null)
  const dropZone = useRef<HTMLButtonElement>(null)
  const localFileList = useRef<HTMLUListElement>(null)
  const continueButton = useRef<HTMLButtonElement>(null)
  const folderInput = useDirectoryInput()
  const [isDragActive, setDragActive] = useState(false)
  const [isFetching, setFetching] = useState(false)
  const [selectionFetchFailed, setSelectionFetchFailed] = useState(false)
  const isBusy = isFetching || readStatus._tag === 'Reading'
  const countToRead = StagedBatch.countToRead(batch)
  // Its tag, since each render may build the status anew.
  useValueChangeEffect(readStatus._tag, () => {
    // Only Cancel import ends a read back at `NotAsked`, and it took itself away.
    if (readStatus._tag === 'NotAsked') continueButton.current?.focus()
  })
  const stageFiles = (files: readonly ReadableFile[]): void => {
    // The batch Continue sent stays as it was while it is read.
    if (isBusy) return
    void Effect.runPromise(
      Effect.forEach(files, (file) => identifyLocalFile(file), {
        concurrency: 'unbounded',
      }).pipe(
        Effect.tap((identified) => {
          applyBatchChange((current) => StagedBatch.withLocalFiles(current, identified))
        })
      )
    )
  }
  const handleOpenFileDialog = (): void => {
    if (!isBusy) fileInput.current?.click()
  }
  const handleOpenFolderDialog = (): void => folderInput.current?.click()
  const handleInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = Array.from(event.target.files ?? [])
    // Reset the input, so choosing the same file twice in a row still
    // fires a change: the browser suppresses it otherwise.
    event.target.value = ''
    if (files.length > 0) stageFiles(files)
  }
  const handleDrop = (event: DragEvent<HTMLButtonElement>): void => {
    event.preventDefault()
    setDragActive(false)
    const files = Array.from(event.dataTransfer.files)
    if (files.length > 0) stageFiles(files)
  }
  const handleDragOver = (event: DragEvent<HTMLButtonElement>): void => {
    // Taken even while busy, so a file dropped then is not opened by the browser.
    event.preventDefault()
    if (isBusy) event.dataTransfer.dropEffect = 'none'
    else setDragActive(true)
  }
  const handleDragLeave = (): void => {
    setDragActive(false)
  }
  const unstageFileById = (id: number): void => {
    // Remove takes itself away: before it goes, focus the next file's Remove,
    // else the previous one's, else, as the list goes too, the drop zone.
    // Each is on the page already, so focus moves before the change.
    const place = batch.localFiles.findIndex((stagedFile) => stagedFile.id === id)
    const items = localFileList.current?.children
    const neighbour = items?.item(place + 1) ?? items?.item(place - 1)
    const nextFocus = neighbour?.querySelector('button') ?? dropZone.current
    nextFocus?.focus()
    applyBatchChange((current) => StagedBatch.withoutLocalFile(current, id))
  }
  const handleServerFilesChange = (serverFiles: SourceFileSelection.Type): void => {
    applyBatchChange((current) => StagedBatch.withServerFiles(current, serverFiles))
  }
  const handleContinue = (): void => {
    if (isBusy) return
    setFetching(true)
    // Two-argument `then`: a `catch` after it would also report a throw in
    // `onContinue` as a failed fetch.
    void fetchSourceFiles(runSmart, batch.serverFiles)
      .then(
        (serverFiles) => {
          setSelectionFetchFailed(false)
          // The read starts with seconds of work that hold the page: send the
          // batch once the busy Continue is on screen.
          return afterNextPaint().then(() => {
            onContinue([...StagedBatch.localFilesToRead(batch), ...serverFiles])
          })
        },
        () => {
          setSelectionFetchFailed(true)
        }
      )
      .finally(() => {
        setFetching(false)
      })
  }
  return (
    <section aria-label={FILE_SOURCE_LABEL} className={styles['import-file-picker']}>
      <div className={styles['import-file-picker__choose']}>
        <button
          ref={dropZone}
          type="button"
          className={cn(
            styles['import-file-picker__drop-zone'],
            isDragActive ? styles['import-file-picker__drop-zone--active'] : null
          )}
          // aria-disabled, not disabled: a disabled control may get no drag
          // events, and a file dropped on it would then be opened by the browser.
          aria-disabled={isBusy}
          onClick={handleOpenFileDialog}
          onDrop={handleDrop}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          {...walkthroughAnchor(ImporterWalkthroughAnchor.dropZone)}
        >
          {DROP_ZONE_LABEL}
        </button>
        <p className={styles['import-file-picker__formats']}>{SUPPORTED_FORMATS_LINE}</p>
        <button
          type="button"
          className={cn('button-3 outline', styles['import-file-picker__folder'])}
          disabled={isBusy}
          onClick={handleOpenFolderDialog}
          {...walkthroughAnchor(ImporterWalkthroughAnchor.chooseFolder)}
        >
          {CHOOSE_FOLDER_LABEL}
        </button>
        {/* Visually hidden rather than `display: none`, which some upload implementations refuse, and out of the focus order: the buttons open each with a programmatic click. */}
        <input
          ref={fileInput}
          type="file"
          tabIndex={-1}
          aria-label={FILE_INPUT_LABEL}
          multiple
          className="sr-only"
          onChange={handleInputChange}
        />
        <input
          ref={folderInput}
          type="file"
          tabIndex={-1}
          aria-label={FOLDER_INPUT_LABEL}
          multiple
          className="sr-only"
          onChange={handleInputChange}
        />
      </div>
      {readStatus._tag === 'Failed' ? (
        <Notice tone="danger">{readFailedMessage(readStatus.failure)}</Notice>
      ) : null}
      {batch.skippedDuplicateFiles.length > 0 ? (
        <Notice tone="warning">
          {skippedDuplicatesMessage(batch.skippedDuplicateFiles.map(skippedFileNameOf))}
        </Notice>
      ) : null}
      {batch.localFiles.length > 0 ? (
        <div className={styles['import-file-picker__list']}>
          <h2 className={cn('text-label-2', styles['import-file-picker__heading'])}>
            {LOCAL_FILES_HEADING}
          </h2>
          <ul ref={localFileList} className={styles['import-file-picker__local-files']}>
            {batch.localFiles.map((stagedFile) => (
              <StagedLocalFileItem
                key={stagedFile.id}
                stagedFile={stagedFile}
                unstageFileById={unstageFileById}
                removeDisabled={isBusy}
              />
            ))}
          </ul>
        </div>
      ) : null}
      <div className={styles['import-file-picker__list']}>
        <ServerSourceFileRows
          selection={batch.serverFiles}
          onSelectionChange={handleServerFilesChange}
          maxPicks={Option.none()}
          selectionFetchFailed={selectionFetchFailed}
          selectionDisabled={isBusy}
        />
      </div>
      <div className={styles['import-file-picker__actions']}>
        {readStatus._tag === 'Reading' ? (
          <LinkButton onClick={onCancelImport}>{CANCEL_IMPORT_LABEL}</LinkButton>
        ) : null}
        <button
          ref={continueButton}
          type="button"
          className="button-3 filled"
          aria-busy={isBusy}
          // aria-disabled, not disabled, while busy: a disabled button drops
          // focus, and the reader who pressed it is left on nothing.
          aria-disabled={isBusy}
          disabled={countToRead === 0}
          onClick={handleContinue}
          {...widestLabel({
            labels: [
              NOTHING_TO_CONTINUE_LABEL,
              continueLabel(1),
              continueLabel(widestCountUpTo(countToRead)),
            ],
            busyLabel: READING_LABEL,
          })}
        >
          {Match.value({ isBusy, countToRead }).pipe(
            Match.when({ isBusy: true }, () => (
              <>
                <InlineSpinner />
                {READING_LABEL}
              </>
            )),
            Match.when({ countToRead: 0 }, () => NOTHING_TO_CONTINUE_LABEL),
            Match.orElse(() => continueLabel(countToRead))
          )}
        </button>
      </div>
    </section>
  )
}

export { ImportFilePicker, ReadStatus }
