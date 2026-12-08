import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { type JSX, useState } from 'react'

import { recordKeyText } from '../../../manual-inspection-record-card-ids.ts'
import {
  HIDE_LABEL,
  sameAsExistingLine,
  SHOW_LABEL,
  showMoreLabel,
} from '../../../wording/plan-text.ts'
import { AutomaticChoiceRecordRow } from '../../automatic-choice-record-row/automatic-choice-record-row.tsx'
import type * as AutomaticChoiceRecordRows from '../../automatic-choice-record-row/automatic-choice-record-rows.ts'
import * as ResourceTypeRows from '../resource-type-rows.ts'
import styles from './resource-type-row-list.module.css'

/** What {@link ResourceTypeRowList} shows and does. */
interface ResourceTypeRowListProps {
  readonly rows: ResourceTypeRows.Type
  /** Opens the existing-record picker its group shows, for the record under `key`: the same function on every render. */
  readonly openExistingRecordPicker: (key: RecordKey.Type) => void
}

/**
 * The rows of one resource type, in one card: the first
 * `ResourceTypeRows.FIRST_PAGE_SIZE` listed rows and more on "Show more",
 * then a line that shows and hides the rows the same as existing ones,
 * folded under it.
 *
 * @remarks
 * How many listed rows are shown and whether the fold is open are this
 * list's own state, so they survive a choice: its group is keyed by its type
 * within its section. Its rows, "Show more" and the fold line are one keyed
 * list, so a row keeps its element, and its select its focus, when a choice
 * moves it between the folded and the listed rows.
 */
const ResourceTypeRowList = ({
  rows,
  openExistingRecordPicker,
}: ResourceTypeRowListProps): JSX.Element => {
  const [shownCount, setShownCount] = useState(ResourceTypeRows.FIRST_PAGE_SIZE)
  const [isUnfolded, setUnfolded] = useState(false)
  const { shownRows, moreCount } = ResourceTypeRows.listedPageOf(rows, shownCount)
  const handleShowMore = (): void => {
    setShownCount((previous) => previous + ResourceTypeRows.PAGE_SIZE)
  }
  const handleToggleFold = (): void => {
    setUnfolded((previous) => !previous)
  }
  const rowItemOf = (row: AutomaticChoiceRecordRows.Row): JSX.Element => (
    <li
      key={recordKeyText(row.entry.record.key)}
      className={styles['resource-type-row-list__item']}
    >
      <AutomaticChoiceRecordRow row={row} openExistingRecordPicker={openExistingRecordPicker} />
    </li>
  )
  const showMoreItem = (
    <li key="show-more" className={styles['resource-type-row-list__item']}>
      <button
        type="button"
        className={styles['resource-type-row-list__more']}
        onClick={handleShowMore}
      >
        {showMoreLabel(moreCount)}
      </button>
    </li>
  )
  const foldItem = (
    <li key="fold" className={styles['resource-type-row-list__item']}>
      <button
        type="button"
        className={styles['resource-type-row-list__fold']}
        aria-expanded={isUnfolded}
        onClick={handleToggleFold}
      >
        <span className={styles['resource-type-row-list__fold-line']}>
          {sameAsExistingLine(rows.folded.length)}
        </span>
        <span className={styles['resource-type-row-list__fold-action']}>
          {isUnfolded ? HIDE_LABEL : SHOW_LABEL}
        </span>
      </button>
    </li>
  )
  // One keyed array, not {listed}{…}{folded}: a row a choice moves between
  // the listed and the folded rows keeps its element, and its select its focus.
  return (
    <ul className={styles['resource-type-row-list']}>
      {[
        ...shownRows.map(rowItemOf),
        ...(moreCount > 0 ? [showMoreItem] : []),
        ...(rows.folded.length > 0 ? [foldItem] : []),
        ...(isUnfolded ? rows.folded.map(rowItemOf) : []),
      ]}
    </ul>
  )
}

export { ResourceTypeRowList }
export type { ResourceTypeRowListProps }
