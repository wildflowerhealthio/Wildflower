import { useRunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { FormatDetector, PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton, Notice } from '@wildflowerhealthio/react-tundraish'
import { walkthroughAnchor } from '@wildflowerhealthio/walkthrough-core'
import { Effect, Match, Option } from 'effect'
import {
  type ChangeEvent,
  type DragEvent,
  type JSX,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react'

import { fetchSourceFiles, useSourceFilesQuery } from '../../queries/source-files.ts'
import { ImporterWalkthroughAnchor } from '../../walkthrough-anchors.ts'
import { ServerSourceFileRows } from '../server-source-file-list/server-source-file-rows.tsx'
import * as SourceFileSelection from '../server-source-file-list/source-file-selection.ts'
import {
  CHOOSE_FILES_LABEL,
  CHOOSE_FOLDER_LABEL,
  continueLabel,
  DROP_ZONE_LABEL,
  FILE_INPUT_LABEL,
  FILE_SOURCE_LABEL,
  FOLDER_INPUT_LABEL,
  LOCAL_FILES_HEADING,
  NOT_RECOGNISED_LINE,
  NOTHING_TO_CONTINUE_LABEL,
  READ_FAILED_MESSAGE,
  READING_LABEL,
  REMOVE_LABEL,
  removeFileLabel,
  SUPPORTED_FORMATS_LINE,
} from '../sources-text.ts'
import * as StagedBatch from '../staged-batch.ts'
import { identifyLocalFile, type ReadableFile } from './local-file.ts'
import styles from './import-file-picker.module.css'

/**
 * Choose files: the staged batch, and every way to add to it. Files from
 * this device are dropped on the zone, chosen through the OS dialog, or
 * chosen as a whole folder; uploaded source files on the FHIR server are
 * ticked. Continue sends the batch to be read.
 *
 * @remarks
 * Drop is an enhancement, not the only path: the zone is itself a button that
 * opens the file dialog, so the whole surface is reachable by keyboard and
 * named for a screen reader. The picker also offers a **folder**: a DICOM
 * study arrives as a directory of hundreds of `.dcm` files, and selecting
 * them by hand is the kind of thing a folder pick exists for. Every file a
 * drop or a dialog yields is identified against the registered formats'
 * detectors and staged, a file no format claims included, which the list
 * shows as not recognised. The server rows come from
 * `ServerSourceFileRows`, their selection the batch's.
 *
 * Presentation and interaction only. Nothing here parses HAR or opens a PDF:
 * both are the format's `decode`'s, one step downstream.
 *
 * @packageDocumentation
 */

/**
 * Where the read of the batch Continue sent is: none asked since Choose
 * files showed (`NotAsked`), under way (`Reading`), or failed (`Failed`).
 */
type ReadStatus = 'NotAsked' | 'Reading' | 'Failed'

/** Props for {@link ImportFilePicker}. */
interface ImportFilePickerProps {
  /**
   * The registered formats' detectors, in registry priority order. Each
   * dropped or chosen file is identified against them as it is staged; the
   * first detector that claims the file wins. Detection is all the picker
   * needs: it never reaches a format's `decode`, which is why this is a
   * `FormatDetector.Type` rather than a whole `FileImporter`.
   */
  readonly detectors: readonly FormatDetector.Type[]
  /** The files staged. */
  readonly batch: StagedBatch.Type
  /**
   * Called with a change to the batch: files staged, removed, or ticked.
   *
   * @remarks
   * A change rather than the batch it makes, since a drop is staged once its
   * bytes are read, by when the batch may have changed.
   */
  readonly onBatchChange: (change: (batch: StagedBatch.Type) => StagedBatch.Type) => void
  /** Where the read of the batch Continue last sent is. */
  readonly readStatus: ReadStatus
  /**
   * Called by Continue with every file the batch sends to be read: the
   * recognised files from this device, in the order staged, then the ticked
   * source files, fetched, in the order the server lists them.
   */
  readonly onContinue: (picks: readonly PickedFile.NamedBytes[]) => void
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
 * A file staged from this device: its name, that no format recognises it
 * when none does, and its Remove.
 */
const StagedLocalFileItem = ({
  localFile,
  onRemove,
}: {
  readonly localFile: StagedBatch.LocalFile
  readonly onRemove: (id: number) => void
}): JSX.Element => {
  const fileName = StagedBatch.LocalFile.$match(localFile, {
    Recognised: ({ file }) => file.fileName,
    Unrecognised: (unrecognised) => unrecognised.fileName,
  })
  const isUnrecognised = StagedBatch.LocalFile.$is('Unrecognised')(localFile)
  return (
    <li
      className={cn(
        styles['import-file-picker__local-file'],
        isUnrecognised ? styles['import-file-picker__local-file--unrecognised'] : null
      )}
    >
      <span className={styles['import-file-picker__local-file-text']}>
        <span className={styles['import-file-picker__local-file-name']}>{fileName}</span>
        {isUnrecognised ? (
          <span className={styles['import-file-picker__local-file-line']}>
            {NOT_RECOGNISED_LINE}
          </span>
        ) : null}
      </span>
      <LinkButton
        aria-label={removeFileLabel(fileName)}
        onClick={() => {
          onRemove(localFile.id)
        }}
      >
        {REMOVE_LABEL}
      </LinkButton>
    </li>
  )
}

/**
 * The picker: the drop zone and the dialogs it and its buttons open, the
 * read failure, the files staged from this device, the server source file
 * rows, and Continue.
 *
 * @remarks
 * Continue fetches the ticked source files, then sends them with the
 * recognised files from this device as one batch (`onContinue`). It is busy
 * while it fetches and while the batch is read, and disabled while the
 * batch would send nothing. A fetch that fails keeps the batch, and the
 * server rows say so.
 */
const ImportFilePicker = ({
  detectors,
  batch,
  onBatchChange,
  readStatus,
  onContinue,
}: ImportFilePickerProps): JSX.Element => {
  const runSmart = useRunSmart()
  const { data } = useSourceFilesQuery()
  const fileInput = useRef<HTMLInputElement>(null)
  const folderInput = useDirectoryInput()
  const [isDragActive, setDragActive] = useState(false)
  const [isFetching, setFetching] = useState(false)
  const [fetchFailed, setFetchFailed] = useState(false)
  const isBusy = isFetching || readStatus === 'Reading'
  const countToRead = StagedBatch.countToRead(batch)
  const stageFiles = (files: readonly ReadableFile[]): Promise<void> =>
    Effect.runPromise(
      Effect.forEach(files, (file) => identifyLocalFile(detectors, file), {
        concurrency: 'unbounded',
      }).pipe(
        Effect.map((staged) => {
          onBatchChange((current) => StagedBatch.withLocalFiles(current, staged))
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
    if (files.length > 0) void stageFiles(files)
  }
  const handleDrop = (event: DragEvent<HTMLButtonElement>): void => {
    event.preventDefault()
    setDragActive(false)
    const files = Array.from(event.dataTransfer.files)
    if (files.length > 0) void stageFiles(files)
  }
  const handleDragOver = (event: DragEvent<HTMLButtonElement>): void => {
    event.preventDefault()
    setDragActive(true)
  }
  const handleDragLeave = (): void => {
    setDragActive(false)
  }
  const handleRemove = (id: number): void => {
    onBatchChange((current) => StagedBatch.withoutLocalFile(current, id))
  }
  const handleServerFilesChange = (serverFiles: SourceFileSelection.Type): void => {
    onBatchChange((current) => StagedBatch.withServerFiles(current, serverFiles))
  }
  const handleContinue = (): void => {
    setFetching(true)
    void Effect.runPromise(
      Effect.tryPromise(() =>
        fetchSourceFiles(
          runSmart,
          SourceFileSelection.inListedOrder(
            batch.serverFiles,
            data?.pages.flatMap((page) => page.sourceFiles) ?? []
          )
        )
      ).pipe(
        Effect.match({
          onFailure: () => {
            setFetching(false)
            setFetchFailed(true)
          },
          onSuccess: (serverFiles) => {
            setFetching(false)
            setFetchFailed(false)
            onContinue([...StagedBatch.localFilesToRead(batch), ...serverFiles])
          },
        })
      )
    )
  }
  return (
    <section aria-label={FILE_SOURCE_LABEL} className={styles['import-file-picker']}>
      <div className={styles['import-file-picker__choose']}>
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
        <p className={styles['import-file-picker__formats']}>{SUPPORTED_FORMATS_LINE}</p>
        <div className={styles['import-file-picker__dialogs']}>
          <button type="button" className="button-3 outline" onClick={handleOpenFileDialog}>
            {CHOOSE_FILES_LABEL}
          </button>
          <button
            type="button"
            className="button-3 outline"
            onClick={handleOpenFolderDialog}
            {...walkthroughAnchor(ImporterWalkthroughAnchor.chooseFolder)}
          >
            {CHOOSE_FOLDER_LABEL}
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          aria-label={FILE_INPUT_LABEL}
          multiple
          className={styles['import-file-picker__file-input']}
          onChange={handleInputChange}
        />
        <input
          ref={folderInput}
          type="file"
          aria-label={FOLDER_INPUT_LABEL}
          multiple
          className={styles['import-file-picker__file-input']}
          onChange={handleInputChange}
        />
      </div>
      {readStatus === 'Failed' ? <Notice tone="danger">{READ_FAILED_MESSAGE}</Notice> : null}
      {batch.localFiles.length > 0 ? (
        <div className={styles['import-file-picker__list']}>
          <h3 className={styles['import-file-picker__heading']}>{LOCAL_FILES_HEADING}</h3>
          <ul className={styles['import-file-picker__local-files']}>
            {batch.localFiles.map((localFile) => (
              <StagedLocalFileItem
                key={localFile.id}
                localFile={localFile}
                onRemove={handleRemove}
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
          fetchFailed={fetchFailed}
        />
      </div>
      <button
        type="button"
        className={cn('button-3 filled', styles['import-file-picker__continue'])}
        aria-busy={isBusy}
        disabled={isBusy || countToRead === 0}
        onClick={handleContinue}
      >
        {isBusy ? (
          <span aria-hidden="true" className={styles['import-file-picker__spinner']} />
        ) : null}
        {Match.value({ isBusy, countToRead }).pipe(
          Match.when({ isBusy: true }, () => READING_LABEL),
          Match.when({ countToRead: 0 }, () => NOTHING_TO_CONTINUE_LABEL),
          Match.orElse(() => continueLabel(countToRead))
        )}
      </button>
    </section>
  )
}

export { ImportFilePicker }
export type { ImportFilePickerProps, ReadStatus }
