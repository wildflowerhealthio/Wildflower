import type { PlanEntry } from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import type { JSX, ReactNode } from 'react'

import { FileTitles } from '../file-titles.tsx'
import { IMPORTED_KICKER, KICKER_SEPARATOR } from '../wording/plan-text.ts'
import * as RecordText from '../wording/record-text.ts'
import { rowTitleOf } from '../wording/row-text.ts'
import styles from './record-lines.module.css'

/** What {@link RecordLines} shows of one imported record. */
interface RecordLinesProps {
  readonly review: Pick<Review, 'readAt' | 'fileSets'>
  readonly entry: PlanEntry.Type
  /** The entries of the records combined into it, whose files are listed with its own; none when none is. */
  readonly otherConstituents: readonly PlanEntry.Type[]
  /** What tells its person apart (`RowText.personDetailIfAny`). */
  readonly detailIfAny: Option.Option<string>
  /** The DOM id of the line of `detailIfAny`, for what the record's control announces. */
  readonly detailDomId?: string
  /** A chip beside its title, if any. */
  readonly chip?: ReactNode
  /** The lines under its files. */
  readonly children: ReactNode
}

/** One line of what is said of a record, under its title. */
const RecordLine = ({
  id,
  children,
}: {
  readonly id?: string
  readonly children: ReactNode
}): JSX.Element => (
  <span id={id} className={styles['record-lines__line']}>
    {children}
  </span>
)

/**
 * An imported record in a list of records that may be one: its title, what
 * tells its person apart, "Imported" and its files, then the lines its list
 * says of it. The combine dialog's list and a same-person question's card
 * both show a record so.
 */
const RecordLines = ({
  review,
  entry,
  otherConstituents,
  detailIfAny,
  detailDomId,
  chip,
  children,
}: RecordLinesProps): JSX.Element => (
  <span className={styles['record-lines']}>
    <span className={styles['record-lines__title']}>
      {rowTitleOf(review.readAt, entry)}
      {chip}
    </span>
    {detailIfAny.pipe(
      Option.map((detail) => (
        <RecordLine key="detail" id={detailDomId}>
          {detail}
        </RecordLine>
      )),
      Option.getOrNull
    )}
    <RecordLine>
      {IMPORTED_KICKER}
      {KICKER_SEPARATOR}
      <FileTitles fileTitles={RecordText.fileTitlesOf(review, [entry, ...otherConstituents])} />
    </RecordLine>
    {children}
  </span>
)

export { RecordLine, RecordLines }
