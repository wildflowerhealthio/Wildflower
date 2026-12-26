import type { JSX } from 'react'

import {
  type BatchOutcome,
  type BatchSummary,
  groupResultsByStatus,
  isPartialBatch,
  type ResourceResult,
  type SkipReason,
  skips,
  type StatusGroup,
  summarizeBatch,
  type WriteIssue,
} from './import-outcome.ts'
import styles from './import-results.module.css'

/**
 * The results view: what a confirmed batch wrote, what it could not, and why —
 * every submitted resource grouped by the response code the server returned,
 * in foldable sections that open to the full diagnostics.
 *
 * @remarks
 * The write half (`persistTransactionBundle`) reports each entry's echoed
 * status and any OperationOutcome diagnostics, so this view groups every
 * file's resources and the linked records across the whole batch by status
 * (failures first, then ascending code): successes fold away, failures open
 * to the server's own messages. Files that had nothing to write are reported
 * in their own section. The batch is one transaction, so a refusal lands
 * nothing and is framed as a failed import, every entry under the one cause;
 * one that went unanswered may have landed, and says so. Either goes back to
 * the review, which the screen has kept;
 * a batch some of whose entries failed is a partial import, a first-class
 * outcome, not a failure banner, with everything that wrote already on the
 * device.
 *
 * @packageDocumentation
 */

/** Props for {@link ImportResults}. */
interface ImportResultsProps {
  /** Every file's result from the confirmed batch. */
  readonly batch: BatchOutcome
  /** Whether an attempt at the batch went unanswered, so it may be on the server though nothing here wrote. */
  readonly mayHaveBeenWritten: boolean
  /** Called to return to the review, offered when nothing wrote. */
  readonly onBackToReview: () => void
  /** Called to discard the results and return to the source picker. */
  readonly onStartOver: () => void
}

/** Heading when every file's resources wrote. */
const COMPLETE_HEADING = 'Import complete'

/** Heading when at least one resource write failed. */
const PARTIAL_HEADING = 'Imported with some failures'

/** Heading when the transaction was refused as a whole. */
const FAILED_HEADING = 'Nothing was imported'

/** Heading when nothing says the batch wrote, and an attempt at it went unanswered. */
const UNANSWERED_HEADING = 'This import may have been written'

/** What to do about an attempt that went unanswered: a second import from the review as it is writes the same ids. */
const UNANSWERED_MESSAGE =
  'The server gave no clear answer to this import, so its records may or may not have been written. To make sure, go back to the review and import again without changing anything: the same records are written over, not added twice. Changing the settings first, or choosing the files again, can add some records twice.'

/** The action that returns to the review of a batch that wrote nothing. */
const BACK_TO_REVIEW_LABEL = 'Back to the review'

/** Heading for the section listing files that had nothing to write. */
const SKIPPED_HEADING = 'Files with nothing to import'

/** `noun` singular when `count === 1`, else its `-s` plural. */
const plural = (count: number, noun: string): string => (count === 1 ? noun : `${noun}s`)

/**
 * The summary row: what wrote of what was attempted, across how many of the
 * files. A batch no file of which was imported can still have written linked
 * records (a stored copy the reviewer linked, every resource naming it
 * excluded), and says so rather than reading as resources across no file.
 */
const summaryText = (summary: BatchSummary): string => {
  if (summary.importedFiles === 0 && summary.attempted > 0) {
    return `Wrote ${summary.written} of ${summary.attempted} linked ${plural(summary.attempted, 'record')}; no file's resources were imported.`
  }
  const excluded = summary.excluded > 0 ? ` (${summary.excluded} excluded)` : ''
  return `Wrote ${summary.written} of ${summary.attempted} ${plural(summary.attempted, 'resource')}${excluded} across ${summary.importedFiles} of ${summary.totalFiles} ${plural(summary.totalFiles, 'file')}.`
}

/** Why a skipped file wrote nothing, in words a reader can act on. */
const skipReasonText = (reason: SkipReason | 'unrecognized'): string => {
  if (reason === 'nothing') return 'Nothing here to import.'
  if (reason === 'unrecognized') return 'File type not recognized.'
  return 'Could not be read.'
}

/** One resource's `Type/id` identity, as the server addressed it. */
const targetLabel = (result: ResourceResult): string => `${result.target.label}/${result.target.id}`

/** One server issue's line: its severity/code and the message. */
const IssueLine = ({ issue }: { readonly issue: WriteIssue }): JSX.Element => (
  <li className={styles.issue}>
    <span className={styles.issueCode}>
      {issue.severity}
      {issue.code === '' ? '' : ` · ${issue.code}`}
    </span>
    {issue.text !== '' && <span className={styles.issueText}>{issue.text}</span>}
  </li>
)

/** One resource's row within a status group: its `Type/id`, its file, and any diagnostics. */
const ResultRow = ({ result }: { readonly result: ResourceResult }): JSX.Element => (
  <li className={styles.resultRow}>
    <span className={styles.target}>{targetLabel(result)}</span>
    <span className={styles.fileName}>{result.title}</span>
    {result.issues.length > 0 && (
      <ul className={styles.issueList}>
        {result.issues.map((issue) => (
          <IssueLine key={`${issue.severity}:${issue.code}:${issue.text}`} issue={issue} />
        ))}
      </ul>
    )}
  </li>
)

/**
 * One status group as a foldable section: its status and count in the summary,
 * open by default when it is a failure so its diagnostics show without a click,
 * folded away when it succeeded.
 */
const StatusSection = ({ group }: { readonly group: StatusGroup }): JSX.Element => (
  <details
    className={styles.statusSection}
    open={!group.ok}
    data-status-ok={group.ok}
    role={group.ok ? undefined : 'alert'}
  >
    <summary className={styles.statusSummary} data-diff-status={group.ok ? 'ok' : 'failed'}>
      {group.status} · {group.results.length} {plural(group.results.length, 'resource')}
    </summary>
    <ul className={styles.resultList}>
      {group.results.map((result) => (
        // Two units can write the same Type/id (shared content across a batch),
        // so the target alone is not unique within a group — pair it with the
        // unit's title.
        <ResultRow key={`${result.title}:${targetLabel(result)}`} result={result} />
      ))}
    </ul>
  </details>
)

/**
 * The results surface. Reads the {@link BatchOutcome}, frames it as a complete
 * or partial import, one that wrote nothing or one that may have, and lists
 * every resource grouped by response code, then the files that had nothing to
 * write.
 */
const ImportResults = ({
  batch,
  mayHaveBeenWritten,
  onBackToReview,
  onStartOver,
}: ImportResultsProps): JSX.Element => {
  const summary = summarizeBatch(batch)
  const groups = groupResultsByStatus(batch)
  const skipped = skips(batch)
  const wroteNothing = summary.written === 0 && summary.attempted > 0
  const isUnanswered = wroteNothing && mayHaveBeenWritten
  const heading = ((): string => {
    if (isUnanswered) return UNANSWERED_HEADING
    if (wroteNothing) return FAILED_HEADING
    return isPartialBatch(batch) ? PARTIAL_HEADING : COMPLETE_HEADING
  })()
  return (
    <section aria-label="Import results" className={styles.results}>
      <h2 className={styles.heading}>{heading}</h2>
      <p role="status" className={styles.summary}>
        {isUnanswered ? UNANSWERED_MESSAGE : summaryText(summary)}
      </p>

      {groups.length > 0 && (
        <div className={styles.groups}>
          {groups.map((group) => (
            <StatusSection key={group.status} group={group} />
          ))}
        </div>
      )}

      {skipped.length > 0 && (
        <section className={styles.subsection} aria-label={SKIPPED_HEADING}>
          <h3 className={styles.subheading}>{SKIPPED_HEADING}</h3>
          <ul className={styles.fileList}>
            {skipped.map((file) => (
              <li key={file.id} className={styles.fileRow}>
                <span className={styles.fileName}>{file.title}</span>
                <span className={styles.fileNote}>{skipReasonText(file.reason)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className={styles.actions}>
        {wroteNothing && (
          <button type="button" className={styles.startOver} onClick={onBackToReview}>
            {BACK_TO_REVIEW_LABEL}
          </button>
        )}
        <button type="button" className={styles.startOver} onClick={onStartOver}>
          Import another archive
        </button>
      </div>
    </section>
  )
}

export {
  BACK_TO_REVIEW_LABEL,
  COMPLETE_HEADING,
  FAILED_HEADING,
  ImportResults,
  type ImportResultsProps,
  PARTIAL_HEADING,
  SKIPPED_HEADING,
  UNANSWERED_HEADING,
}
