import { useRunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { walkthroughAnchor } from '@wildflowerhealthio/walkthrough-core'
import { Array as Arr, DateTime, Effect, HashSet, Option } from 'effect'
import { type JSX, useEffect, useMemo, useRef, useState } from 'react'

import {
  fetchSourceFile,
  type SourceFileRow,
  useSourceFilesQuery,
} from '../../queries/source-files.ts'
import { ImporterWalkthroughAnchor } from '../../walkthrough-anchors.ts'
import {
  LIST_EMPTY,
  LIST_LOAD_ERROR,
  LIST_LOADING,
  LOADING_MORE,
  PREVIEW_LABEL,
  previewRowLabel,
  selectRowLabel,
  SERVER_READ_ERROR,
  SERVER_SOURCE_FILES_HEADING,
  sourceOfLine,
  UNDATED_LABEL,
  UNTITLED_LABEL,
  USE_AS_SOURCE_LABEL,
  USE_SELECTED_AS_SOURCE_LABEL,
} from '../sources-text.ts'
import { SourceFilePreviewDialog } from './source-file-preview/source-file-preview-dialog.tsx'
import * as SourceFileSelection from './source-file-selection.ts'
import styles from './server-source-file-list.module.css'

/**
 * Uploaded source files on the device's own FHIR server, as a pick source: one
 * flat list of rows across every registered format (HAR, LifeLabs PDF, DICOM),
 * paged as the reader scrolls. Each row carries a selection control and an
 * explicit **Preview** action; the selection is handed on together by the one
 * **Use selected as source** button.
 *
 * @remarks
 * Its own component, beside the import file picker that shows it, so a host
 * outside this slice (the anonymizer shell's `serverSource` slot) can offer
 * the same server picks without the whole picker. Reads only: the list is a
 * search, a preview is a `DocumentReference` GET plus a bytes render, a pick
 * is the same GET plus the file's own name and bytes; nothing here writes.
 *
 * The list decides nothing about what one import *is*, and groups nothing. A
 * selection is handed on as one list of files, and the format's decode is what
 * says which of them belong together.
 *
 * @packageDocumentation
 */

/**
 * The `name` the radios share when the host takes exactly one file: one name
 * across the rows makes them one group, so a reader gets the browser's own
 * radio semantics (arrow keys rove, one is checked).
 */
const SINGLE_PICK_GROUP = 'server-source-file'

/** Props for {@link ServerSourceFileList}. */
interface ServerSourceFileListProps {
  /** Called with the fetched files once the selected rows resolve. */
  readonly onPick: (picked: readonly PickedFile.NamedBytes[]) => void
  /**
   * How many rows may be selected at once. Left out, there is no cap.
   *
   * @remarks
   * `1` is a host with nowhere to put a twelve-file pick: the anonymizer's
   * `serverSource` slot. It renders the rows as radios, so selecting one
   * deselects every other, and names the action **Use as source**. Any other
   * cap disables the remaining rows' checkboxes once it is reached.
   */
  readonly maxPicks?: number | undefined
}

/**
 * One source file: its name, the resource it is a source of when it names one,
 * its date, its selection control, and its Preview action. Under a cap of one
 * its control is a radio, else a checkbox, disabled once the cap is reached
 * while it is not selected.
 */
const SourceFileRowItem = ({
  row,
  maxPicks,
  selection,
  onToggle,
  onPreview,
}: {
  readonly row: SourceFileRow
  /** How many source files may be selected at once; `None` for no cap. */
  readonly maxPicks: Option.Option<number>
  readonly selection: SourceFileSelection.Type
  readonly onToggle: (row: SourceFileRow) => void
  readonly onPreview: (row: SourceFileRow) => void
}): JSX.Element => {
  const title = Option.getOrElse(row.title, () => UNTITLED_LABEL)
  const isSelected = HashSet.has(selection, row.id)
  const takesOne = SourceFileSelection.takesOne(maxPicks)
  return (
    <li>
      <div className={styles['server-source-file-list__meta']}>
        <input
          type={takesOne ? 'radio' : 'checkbox'}
          {...(takesOne ? { name: SINGLE_PICK_GROUP } : {})}
          className={styles['server-source-file-list__select']}
          checked={isSelected}
          disabled={!isSelected && SourceFileSelection.isCapReached(maxPicks, selection)}
          aria-label={selectRowLabel(title)}
          onChange={() => {
            onToggle(row)
          }}
        />
        <span className={styles['server-source-file-list__title']}>{title}</span>
        {row.related.pipe(
          Option.map((related) => (
            <span key="source-of" className={styles['server-source-file-list__related']}>
              {sourceOfLine(related)}
            </span>
          )),
          Option.getOrNull
        )}
        <span className={styles['server-source-file-list__date']}>
          {row.lastUpdated.pipe(
            Option.map(DateTime.formatIsoDate),
            Option.getOrElse(() => UNDATED_LABEL)
          )}
        </span>
      </div>
      <div className={styles['server-source-file-list__actions']}>
        <button
          type="button"
          className={styles['server-source-file-list__action']}
          aria-label={previewRowLabel(title)}
          onClick={() => {
            onPreview(row)
          }}
        >
          {PREVIEW_LABEL}
        </button>
      </div>
    </li>
  )
}

/**
 * What the list holds: that its first page failed or is loading, that the
 * server holds no source file, or a row per source file.
 */
const SourceFileRows = ({
  rows,
  isError,
  isPending,
  maxPicks,
  selection,
  onToggle,
  onPreview,
}: {
  readonly rows: readonly SourceFileRow[]
  readonly isError: boolean
  readonly isPending: boolean
  readonly maxPicks: Option.Option<number>
  readonly selection: SourceFileSelection.Type
  readonly onToggle: (row: SourceFileRow) => void
  readonly onPreview: (row: SourceFileRow) => void
}): JSX.Element => {
  if (isError) {
    return (
      <p role="alert" className={styles['server-source-file-list__error']}>
        {LIST_LOAD_ERROR}
      </p>
    )
  }
  if (isPending) {
    return (
      <p role="status" className={styles['server-source-file-list__status']}>
        {LIST_LOADING}
      </p>
    )
  }
  if (!Arr.isNonEmptyReadonlyArray(rows)) {
    return <p className={styles['server-source-file-list__status']}>{LIST_EMPTY}</p>
  }
  return (
    <ul className={styles['server-source-file-list__rows']}>
      {rows.map((row) => (
        <SourceFileRowItem
          key={row.id}
          row={row}
          maxPicks={maxPicks}
          selection={selection}
          onToggle={onToggle}
          onPreview={onPreview}
        />
      ))}
    </ul>
  )
}

/**
 * The uploaded-source-files list: a flat, multi-selectable list with an
 * explicit **Preview** per row, one action that takes the selection, and a
 * sentinel at its end that pages the rest in as it scrolls into view.
 *
 * @remarks
 * The selected rows are read back together and handed on as one list, so the
 * decode sees every file the reviewer selected, and groups them itself. The
 * action shows once there are rows, disabled while nothing is selected. The
 * sentinel's observer is only built while there is a next page, so a list
 * read to its end never touches `IntersectionObserver`.
 */
const ServerSourceFileList = ({ onPick, maxPicks }: ServerSourceFileListProps): JSX.Element => {
  const cap = useMemo(() => Option.fromNullable(maxPicks), [maxPicks])
  const runSmart = useRunSmart()
  const { data, isError, isPending, hasNextPage, isFetchingNextPage, fetchNextPage } =
    useSourceFilesQuery()
  const [readError, setReadError] = useState<Option.Option<string>>(Option.none())
  const [previewing, setPreviewing] = useState<Option.Option<SourceFileRow>>(Option.none())
  const [selection, setSelection] = useState<SourceFileSelection.Type>(SourceFileSelection.empty)
  const rows = useMemo(
    (): readonly SourceFileRow[] => data?.pages.flatMap((page) => page.sourceFiles) ?? [],
    [data]
  )
  const sentinel = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const node = sentinel.current
    if (node === null || !hasNextPage) return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && !isFetchingNextPage) {
        void fetchNextPage()
      }
    })
    observer.observe(node)
    return () => {
      observer.disconnect()
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage])
  const handleToggle = (row: SourceFileRow): void => {
    setSelection((current) => SourceFileSelection.toggled(cap, current, row.id))
  }
  const handlePreview = (row: SourceFileRow): void => {
    setPreviewing(Option.some(row))
  }
  const handleClosePreview = (): void => {
    setPreviewing(Option.none())
  }
  const handlePickSelected = (): void => {
    const chosen = rows.filter((row) => HashSet.has(selection, row.id))
    void Effect.runPromise(
      Effect.tryPromise(() =>
        Promise.all(chosen.map((row) => fetchSourceFile(runSmart, row)))
      ).pipe(
        Effect.match({
          onFailure: () => {
            setReadError(Option.some(SERVER_READ_ERROR))
          },
          onSuccess: (picked) => {
            setReadError(Option.none())
            setSelection(SourceFileSelection.empty)
            onPick(picked)
          },
        })
      )
    )
  }
  return (
    <div className={styles['server-source-file-list']}>
      <h3
        className={styles['server-source-file-list__heading']}
        {...walkthroughAnchor(ImporterWalkthroughAnchor.serverSourceFiles)}
      >
        {SERVER_SOURCE_FILES_HEADING}
      </h3>
      {readError.pipe(
        Option.map((message) => (
          <p key="read-error" role="alert" className={styles['server-source-file-list__error']}>
            {message}
          </p>
        )),
        Option.getOrNull
      )}
      <SourceFileRows
        rows={rows}
        isError={isError}
        isPending={isPending}
        maxPicks={cap}
        selection={selection}
        onToggle={handleToggle}
        onPreview={handlePreview}
      />
      {rows.length > 0 ? (
        <button
          type="button"
          className={cn(
            styles['server-source-file-list__action'],
            styles['server-source-file-list__action--use']
          )}
          disabled={HashSet.size(selection) === 0}
          onClick={handlePickSelected}
        >
          {SourceFileSelection.takesOne(cap) ? USE_AS_SOURCE_LABEL : USE_SELECTED_AS_SOURCE_LABEL}
        </button>
      ) : null}
      {isFetchingNextPage ? (
        <p role="status" className={styles['server-source-file-list__status']}>
          {LOADING_MORE}
        </p>
      ) : null}
      {hasNextPage ? <div ref={sentinel} aria-hidden="true" /> : null}
      <SourceFilePreviewDialog previewing={previewing} onClose={handleClosePreview} />
    </div>
  )
}

export { ServerSourceFileList }
export type { ServerSourceFileListProps }
