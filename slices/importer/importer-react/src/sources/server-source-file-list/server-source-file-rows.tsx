import { cn, useElementEntersViewListener } from '@wildflowerhealthio/react-kitchen-sink'
import { walkthroughAnchor } from '@wildflowerhealthio/walkthrough-core'
import { Array as Arr, DateTime, Option } from 'effect'
import { type JSX, type ReactNode, useCallback, useMemo, useState } from 'react'

import { type SourceFileRow, useSourceFilesQuery } from '../../queries/source-files.ts'
import { formatRegistry } from '../../registry.ts'
import { ImporterWalkthroughAnchor } from '../../walkthrough-anchors.ts'
import {
  LIST_EMPTY,
  LIST_LOAD_ERROR,
  LIST_LOADING,
  LOADING_MORE,
  PREVIEW_LABEL,
  previewRowLabel,
  rowFileNameOf,
  selectRowLabel,
  SERVER_READ_ERROR,
  SERVER_SOURCE_FILES_HEADING,
  sourceOfLine,
  UNDATED_LABEL,
} from '../sources-text.ts'
import { SourceFilePreviewDialog } from './source-file-preview/source-file-preview-dialog.tsx'
import * as SourceFileSelection from './source-file-selection.ts'
import styles from './server-source-file-rows.module.css'

/**
 * Uploaded source files on the FHIR server, as rows to select: one flat list
 * across every registered format (HAR, LifeLabs PDF, DICOM), paged as the
 * reader scrolls, each row with a selection control and an explicit
 * **Preview**. The selection is its caller's, and so is what is done with it.
 *
 * @remarks
 * Two callers hold a selection over these rows: the import file picker,
 * whose staged batch holds the ticked rows until Continue, and
 * `ServerSourceFileList`, the anonymizer's pick source, with its own
 * selection and its **Use as source** action. Both fetch what is selected
 * through `fetchSourceFiles`. Reads only: the list is a search, and a
 * preview is a `DocumentReference` GET plus a bytes render.
 *
 * @packageDocumentation
 */

/**
 * The `name` the radios share when the caller takes exactly one file: one
 * name across the rows makes them one group, so a reader gets the browser's
 * own radio semantics (arrow keys rove, one is checked).
 */
const SINGLE_PICK_GROUP = 'server-source-file'

/** Props for {@link ServerSourceFileRows}. */
interface ServerSourceFileRowsProps {
  /** The rows selected. */
  readonly selection: SourceFileSelection.Type
  /** Called with the selection once a row is toggled. */
  readonly onSelectionChange: (selection: SourceFileSelection.Type) => void
  /**
   * How many rows may be selected at once; `None` for no cap.
   *
   * @remarks
   * `Some(1)` renders the rows as radios, so selecting one deselects every
   * other. Any other cap disables the remaining rows' checkboxes once it is
   * reached.
   */
  readonly maxPicks: Option.Option<number>
  /**
   * Whether fetching the ticked source files' bytes from the server failed,
   * the last time Continue or Use as source asked for them.
   */
  readonly selectionFetchFailed: boolean
  /** Whether every row's selection control is disabled, as while Continue's batch is read. */
  readonly selectionDisabled: boolean
  /** What follows the rows once the server lists any: the list's Use as source. */
  readonly children?: ReactNode
}

/**
 * One source file: its selection control, titled by its format with its file
 * name beneath and the resource it is a source of when it names one, then its
 * date and its Preview action. Under a cap of one
 * its control is a radio, else a checkbox, disabled once the cap is reached
 * while it is not selected, and whenever the selection is disabled.
 */
const SourceFileRowItem = ({
  row,
  maxPicks,
  selection,
  selectionDisabled,
  onToggle,
  onPreview,
}: {
  readonly row: SourceFileRow
  /** How many source files may be selected at once; `None` for no cap. */
  readonly maxPicks: Option.Option<number>
  readonly selection: SourceFileSelection.Type
  readonly selectionDisabled: boolean
  readonly onToggle: (row: SourceFileRow) => void
  readonly onPreview: (row: SourceFileRow) => void
}): JSX.Element => {
  const fileName = rowFileNameOf(row)
  const isSelected = SourceFileSelection.isSelected(selection, row.id)
  const takesOne = SourceFileSelection.takesOne(maxPicks)
  return (
    <li className={styles['server-source-file-rows__row']}>
      <input
        type={takesOne ? 'radio' : 'checkbox'}
        {...(takesOne ? { name: SINGLE_PICK_GROUP } : {})}
        className={styles['server-source-file-rows__select']}
        checked={isSelected}
        disabled={
          selectionDisabled ||
          (!isSelected && SourceFileSelection.isCapReached(maxPicks, selection))
        }
        aria-label={selectRowLabel(fileName)}
        onChange={() => {
          onToggle(row)
        }}
      />
      <span className={styles['server-source-file-rows__text']}>
        <span className={styles['server-source-file-rows__title']}>
          {formatRegistry[row.format].display.title}
        </span>
        <span className={styles['server-source-file-rows__file-name']}>{fileName}</span>
        {row.relatedReference.pipe(
          Option.map(({ display }) => (
            <span key="source-of" className={styles['server-source-file-rows__related']}>
              {sourceOfLine(Option.fromNullable(display))}
            </span>
          )),
          Option.getOrNull
        )}
      </span>
      <span className={styles['server-source-file-rows__aside']}>
        <span className={styles['server-source-file-rows__date']}>
          {row.lastUpdated.pipe(
            Option.map(DateTime.formatIsoDate),
            Option.getOrElse(() => UNDATED_LABEL)
          )}
        </span>
        <button
          type="button"
          className={styles['server-source-file-rows__preview']}
          aria-label={previewRowLabel(fileName)}
          onClick={() => {
            onPreview(row)
          }}
        >
          {PREVIEW_LABEL}
        </button>
      </span>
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
  selectionDisabled,
  onToggle,
  onPreview,
}: {
  readonly rows: readonly SourceFileRow[]
  readonly isError: boolean
  readonly isPending: boolean
  readonly maxPicks: Option.Option<number>
  readonly selection: SourceFileSelection.Type
  readonly selectionDisabled: boolean
  readonly onToggle: (row: SourceFileRow) => void
  readonly onPreview: (row: SourceFileRow) => void
}): JSX.Element => {
  if (isError) {
    return (
      <p role="alert" className={styles['server-source-file-rows__error']}>
        {LIST_LOAD_ERROR}
      </p>
    )
  }
  if (isPending) {
    return (
      <p role="status" className={styles['server-source-file-rows__status']}>
        {LIST_LOADING}
      </p>
    )
  }
  if (!Arr.isNonEmptyReadonlyArray(rows)) {
    return <p className={styles['server-source-file-rows__status']}>{LIST_EMPTY}</p>
  }
  return (
    <ul className={styles['server-source-file-rows__rows']}>
      {rows.map((row) => (
        <SourceFileRowItem
          key={row.id}
          row={row}
          maxPicks={maxPicks}
          selection={selection}
          selectionDisabled={selectionDisabled}
          onToggle={onToggle}
          onPreview={onPreview}
        />
      ))}
    </ul>
  )
}

/**
 * The uploaded source files' heading, what a failed fetch of the selection
 * says, the rows, what the caller puts after them once there are any, and the
 * end of the list, which loads the next page as it scrolls into view.
 *
 * @remarks
 * A toggle hands the caller the selection with the row in its listed place,
 * since only the rows know the order the server lists them in.
 */
const ServerSourceFileRows = ({
  selection,
  onSelectionChange,
  maxPicks,
  selectionFetchFailed,
  selectionDisabled,
  children,
}: ServerSourceFileRowsProps): JSX.Element => {
  const { data, isError, isPending, hasNextPage, isFetchingNextPage, fetchNextPage } =
    useSourceFilesQuery()
  const [previewing, setPreviewing] = useState<Option.Option<SourceFileRow>>(Option.none())
  const rows = useMemo(
    (): readonly SourceFileRow[] => data?.pages.flatMap((page) => page.sourceFiles) ?? [],
    [data]
  )
  const [listEndIntersectionTarget, setListEndIntersectionTarget] = useState<HTMLDivElement | null>(
    null
  )
  const handleListEndEntersView = useCallback((): void => {
    if (!isFetchingNextPage) void fetchNextPage()
  }, [isFetchingNextPage, fetchNextPage])
  useElementEntersViewListener(listEndIntersectionTarget, handleListEndEntersView)
  const handleToggle = (row: SourceFileRow): void => {
    onSelectionChange(SourceFileSelection.toggled(maxPicks, rows, selection, row))
  }
  const handlePreview = (row: SourceFileRow): void => {
    setPreviewing(Option.some(row))
  }
  const handleClosePreview = (): void => {
    setPreviewing(Option.none())
  }
  return (
    <>
      <h3
        className={cn('text-label-2', styles['server-source-file-rows__heading'])}
        {...walkthroughAnchor(ImporterWalkthroughAnchor.serverSourceFiles)}
      >
        {SERVER_SOURCE_FILES_HEADING}
      </h3>
      {selectionFetchFailed ? (
        <p role="alert" className={styles['server-source-file-rows__error']}>
          {SERVER_READ_ERROR}
        </p>
      ) : null}
      <SourceFileRows
        rows={rows}
        isError={isError}
        isPending={isPending}
        maxPicks={maxPicks}
        selection={selection}
        selectionDisabled={selectionDisabled}
        onToggle={handleToggle}
        onPreview={handlePreview}
      />
      {rows.length > 0 ? children : null}
      {isFetchingNextPage ? (
        <p role="status" className={styles['server-source-file-rows__status']}>
          {LOADING_MORE}
        </p>
      ) : null}
      {hasNextPage ? (
        // A new element once each page lands, observed afresh, so an end
        // still in view then reads the next page, however fast it came.
        <div key={data?.pages.length} ref={setListEndIntersectionTarget} aria-hidden="true" />
      ) : null}
      <SourceFilePreviewDialog previewing={previewing} onClose={handleClosePreview} />
    </>
  )
}

export { ServerSourceFileRows }
