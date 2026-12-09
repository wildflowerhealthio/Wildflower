import { useQuery } from '@tanstack/react-query'
import { DicomFilePreview } from '@wildflowerhealthio/dicom-importer-react'
import { useRunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { Dialog } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, useEffect, useMemo } from 'react'

import { SOURCE_FILES_QUERY_KEY } from '../../../queries/keys.ts'
import { fetchSourceFile, type SourceFileRow } from '../../../queries/source-files.ts'
import { formatRegistry } from '../../../registry.ts'
import {
  binaryFileNotice,
  CLOSE_LABEL,
  DOWNLOAD_RAW_LABEL,
  PDF_FALLBACK,
  pdfFrameTitle,
  PREVIEW_DIALOG_TITLE,
  PREVIEW_LOADING,
  SERVER_READ_ERROR,
  tooLargeToPreviewNotice,
} from '../../sources-text.ts'
import styles from './source-file-preview-dialog.module.css'

/**
 * The size above which a JSON source file is not shown inline: a
 * multi-megabyte HAR shown whole janks the tab, and "Download raw" still
 * inspects it.
 */
const JSON_PREVIEW_SIZE_LIMIT = 5 * 1024 * 1024

/** What {@link SourceFilePreviewDialog} shows and does. */
interface SourceFilePreviewDialogProps {
  /** The source file being previewed; `None` while the dialog is closed. */
  readonly previewing: Option.Option<SourceFileRow>
  /** The reviewer dismissed the dialog. */
  readonly onClose: () => void
}

/**
 * A `blob:` URL for `bytes`, revoked on unmount and made again when the bytes
 * or content type change.
 *
 * @remarks
 * Made in `useMemo`, so the first render already has one, and revoked by the
 * paired effect's cleanup. `new Uint8Array(bytes)` copies into a fresh
 * `ArrayBuffer`-backed view, which is what `BlobPart` takes: the source
 * file's bytes are a `Uint8Array<ArrayBufferLike>`, which is not one.
 */
const useBlobUrl = (bytes: Uint8Array, contentType: string): string => {
  const blobUrl = useMemo(
    () => URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: contentType })),
    [bytes, contentType]
  )
  useEffect(
    () => (): void => {
      URL.revokeObjectURL(blobUrl)
    },
    [blobUrl]
  )
  return blobUrl
}

/**
 * A JSON source file's UTF-8 text, pretty-printed when it parses, else as it
 * is, since a preview is for seeing what the file holds, not how a parser
 * reads it; nothing above {@link JSON_PREVIEW_SIZE_LIMIT}, only why.
 */
const JsonContents = ({ bytes }: { readonly bytes: Uint8Array }): JSX.Element => {
  const text = useMemo((): Option.Option<string> => {
    if (bytes.length > JSON_PREVIEW_SIZE_LIMIT) return Option.none()
    const decoded = new TextDecoder().decode(bytes)
    try {
      const parsed: unknown = JSON.parse(decoded)
      return Option.some(JSON.stringify(parsed, null, 2))
    } catch {
      return Option.some(decoded)
    }
  }, [bytes])
  return text.pipe(
    Option.map((shown) => (
      <pre key="json" data-testid="preview-json">
        {shown}
      </pre>
    )),
    Option.getOrElse(() => <p key="too-large">{tooLargeToPreviewNotice(bytes.length)}</p>)
  )
}

/**
 * What the preview shows of a source file's bytes, by its format's content
 * type: the DICOM preview, a PDF in a frame at `blobUrl`, JSON or a HAR as
 * text, anything else as a notice of its size.
 *
 * @remarks
 * A browser that cannot show a PDF shows the fallback inside the frame;
 * "Download raw" outside it still works. A host whose Content-Security-Policy
 * restricts `frame-src` must allow `blob:` for the frame to load.
 */
const SourceFileContents = ({
  fileName,
  bytes,
  contentType,
  blobUrl,
}: {
  readonly fileName: string
  readonly bytes: Uint8Array
  readonly contentType: string
  readonly blobUrl: string
}): JSX.Element => {
  if (contentType === 'application/dicom') {
    return <DicomFilePreview bytes={bytes} fileName={fileName} />
  }
  if (contentType === 'application/pdf') {
    return (
      <iframe
        src={blobUrl}
        title={pdfFrameTitle(fileName)}
        sandbox="allow-scripts"
        data-testid="preview-pdf-frame"
      >
        {PDF_FALLBACK}
      </iframe>
    )
  }
  if (contentType === 'application/json' || contentType === 'application/har+json') {
    return <JsonContents bytes={bytes} />
  }
  return <p data-testid="preview-binary">{binaryFileNotice(bytes.length)}</p>
}

/** A source file read back: its name, its contents, and "Download raw" and Close. */
const ReadSourceFile = ({
  fileName,
  bytes,
  contentType,
  onClose,
}: {
  readonly fileName: string
  readonly bytes: Uint8Array
  /** Its format's content type, which its raw bytes are downloaded as. */
  readonly contentType: string
  readonly onClose: () => void
}): JSX.Element => {
  const blobUrl = useBlobUrl(bytes, contentType)
  return (
    <div>
      <div>
        <span>{fileName}</span>
      </div>
      <SourceFileContents
        fileName={fileName}
        bytes={bytes}
        contentType={contentType}
        blobUrl={blobUrl}
      />
      <div>
        <a href={blobUrl} download={fileName} data-testid="preview-download">
          {DOWNLOAD_RAW_LABEL}
        </a>
        <button
          type="button"
          className={styles['source-file-preview-dialog__close']}
          onClick={() => {
            onClose()
          }}
        >
          {CLOSE_LABEL}
        </button>
      </div>
    </div>
  )
}

/**
 * The dialog's body for `row`: loading, could not be read, or the source file
 * read back.
 *
 * @remarks
 * `row` is read back from the server once per open, by a keyed query, so its
 * own loading, error and data states drive what shows, with no state set in
 * an effect. Nothing is kept or retried: the preview is read afresh each time
 * it opens.
 */
const SourceFilePreviewBody = ({
  row,
  onClose,
}: {
  readonly row: SourceFileRow
  readonly onClose: () => void
}): JSX.Element => {
  const runSmart = useRunSmart()
  const { isPending, isError, data } = useQuery({
    queryKey: [...SOURCE_FILES_QUERY_KEY, 'preview', row.format, row.id] as const,
    queryFn: () => fetchSourceFile(runSmart, row),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
  if (isPending) return <p role="status">{PREVIEW_LOADING}</p>
  if (isError) {
    return (
      <p role="alert" className={styles['source-file-preview-dialog__error']}>
        {SERVER_READ_ERROR}
      </p>
    )
  }
  return (
    <ReadSourceFile
      fileName={data.fileName}
      bytes={data.bytes}
      contentType={formatRegistry[row.format].sourceFileFormat.contentType}
      onClose={onClose}
    />
  )
}

/**
 * The preview of a source file's raw contents, by its format's content type.
 *
 * @remarks
 * The `Dialog` stays mounted so it can play its close animation; its body
 * mounts only while a source file is previewed, so the body's read and its
 * `blob:` URL are made once per open.
 */
const SourceFilePreviewDialog = ({
  previewing,
  onClose,
}: SourceFilePreviewDialogProps): JSX.Element => (
  <Dialog open={Option.isSome(previewing)} onClose={onClose} title={PREVIEW_DIALOG_TITLE}>
    {previewing.pipe(
      Option.map((row) => (
        <SourceFilePreviewBody key="source-file-preview-body" row={row} onClose={onClose} />
      )),
      Option.getOrNull
    )}
  </Dialog>
)

export { SourceFilePreviewDialog }
export type { SourceFilePreviewDialogProps }
