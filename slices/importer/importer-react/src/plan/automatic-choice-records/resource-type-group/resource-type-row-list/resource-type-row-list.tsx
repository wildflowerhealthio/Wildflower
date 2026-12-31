import { type RecordKey, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import { Option } from 'effect'
import { type JSX, type RefObject, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import { FoldLine } from '../../../fold-line.tsx'
import { recordKeyText } from '../../../manual-inspection-record-card-ids.ts'
import { sameAsExistingLine, showMoreLabel } from '../../../wording/plan-text.ts'
import { AutomaticChoiceRecordRow } from '../../automatic-choice-record-row/automatic-choice-record-row.tsx'
import type * as AutomaticChoiceRecordRows from '../../automatic-choice-record-row/automatic-choice-record-rows.ts'
import * as ResourceTypeRows from '../resource-type-rows.ts'
import styles from './resource-type-row-list.module.css'

/** How the rows of a type whose imported records can be combined open the combine dialog. */
interface CombiningFromRows {
  /** Opens the combine dialog with the record under `key` ticked: the same function on every render. */
  readonly openCombineDialog: (key: RecordKey.Type) => void
  /** Whether there is another record that `record` can be combined with. */
  readonly canBeCombined: (record: RecordKeyed.Type) => boolean
}

/** What {@link ResourceTypeRowList} shows and does. */
interface ResourceTypeRowListProps {
  readonly rows: ResourceTypeRows.Type
  /** Opens the existing-record picker its group shows, for the record under `key`: the same function on every render. */
  readonly openExistingRecordPicker: (key: RecordKey.Type) => void
  /** How a row's record is combined with another ({@link CombiningFromRows}); none for a type whose records are not. */
  readonly combining?: CombiningFromRows
  /** Where focus goes when a change takes a row holding it off the page: its group's heading, focusable from script. */
  readonly fallbackFocus: RefObject<HTMLElement | null>
}

/** What {@link ShowMoreItem} shows and does. */
interface ShowMoreItemProps {
  /** How many more rows it shows: "Show 20 more". */
  readonly moreCount: number
  /** Shows the next `moreCount` rows. */
  readonly onShowMore: () => void
}

/**
 * An item of the list holding "Show N more", under the rows it shows more of.
 * The last page takes it away, so focus moves to the choice of the first row
 * shown in its place.
 */
const ShowMoreItem = ({ moreCount, onShowMore }: ShowMoreItemProps): JSX.Element => {
  const itemRef = useRef<HTMLLIElement>(null)
  const handleShowMore = (): void => {
    const list = itemRef.current?.parentElement
    const place = Array.from(list?.children ?? []).findIndex((item) => item === itemRef.current)
    flushSync(onShowMore)
    if (itemRef.current === null) list?.children.item(place)?.querySelector('select')?.focus()
  }
  return (
    <li ref={itemRef} className={styles['resource-type-row-list__item']}>
      <button
        type="button"
        className={styles['resource-type-row-list__more']}
        onClick={handleShowMore}
      >
        {showMoreLabel(moreCount)}
      </button>
    </li>
  )
}

/**
 * The rows of one resource type, in one card: the first page of listed rows
 * and more on "Show more", then a fold line (`FoldLine`) that shows and hides
 * the rows the same as existing ones, folded under it a page at a time with a
 * "Show more" of their own (`ResourceTypeRows.LISTED_PAGING`, `FOLDED_PAGING`).
 *
 * @remarks
 * How many rows of each kind are shown and whether the fold is open are this
 * list's own state, so they survive a choice: its group is keyed by its type
 * within its section. Folding again puts the folded rows back to their first
 * page, so unfolding never mounts more than one page. Its rows, each "Show
 * more" and the fold line are one keyed list, so a row keeps its element,
 * and its select its focus, when a choice moves it between the folded and
 * the listed rows, and a "Show more" keeps its focus as its rows come in
 * above it. The last page takes its "Show more" away, so focus moves to the
 * choice of the first row it shows.
 */
const ResourceTypeRowList = ({
  rows,
  openExistingRecordPicker,
  combining,
  fallbackFocus,
}: ResourceTypeRowListProps): JSX.Element => {
  const [listedShownCount, setListedShownCount] = useState(
    ResourceTypeRows.LISTED_PAGING.firstPageSize
  )
  const [foldedShownCount, setFoldedShownCount] = useState(
    ResourceTypeRows.FOLDED_PAGING.firstPageSize
  )
  const [isUnfolded, setUnfolded] = useState(false)
  const listedPage = ResourceTypeRows.pageOf(
    ResourceTypeRows.LISTED_PAGING,
    rows.listed,
    listedShownCount
  )
  const foldedPage = ResourceTypeRows.pageOf(
    ResourceTypeRows.FOLDED_PAGING,
    rows.folded,
    foldedShownCount
  )
  const handleShowMoreListed = (): void => {
    setListedShownCount((previous) => previous + ResourceTypeRows.LISTED_PAGING.pageSize)
  }
  const handleShowMoreFolded = (): void => {
    setFoldedShownCount((previous) => previous + ResourceTypeRows.FOLDED_PAGING.pageSize)
  }
  const handleToggleFold = (): void => {
    setUnfolded((previous) => !previous)
    setFoldedShownCount(ResourceTypeRows.FOLDED_PAGING.firstPageSize)
  }
  const rowItemOf = (row: AutomaticChoiceRecordRows.Row): JSX.Element => (
    <li
      key={recordKeyText(RecordKeyed.keyOf(row))}
      className={styles['resource-type-row-list__item']}
    >
      <AutomaticChoiceRecordRow
        row={row}
        openExistingRecordPicker={openExistingRecordPicker}
        openCombineDialog={Option.fromNullable(combining).pipe(
          Option.filter(({ canBeCombined }) => canBeCombined(row)),
          Option.map(({ openCombineDialog }) => openCombineDialog)
        )}
        fallbackFocus={fallbackFocus}
      />
    </li>
  )
  const foldItem = (
    <li key="fold" className={styles['resource-type-row-list__item']}>
      <FoldLine
        line={sameAsExistingLine(rows.folded.length)}
        isUnfolded={isUnfolded}
        onToggle={handleToggleFold}
      />
    </li>
  )
  // One keyed array, not {listed}{…}{folded}: a row a choice moves between
  // the listed and the folded rows keeps its element, and its select its focus.
  return (
    <ul className={styles['resource-type-row-list']}>
      {[
        ...listedPage.shownRows.map(rowItemOf),
        ...(listedPage.moreCount > 0
          ? [
              <ShowMoreItem
                key="show-more-listed"
                moreCount={listedPage.moreCount}
                onShowMore={handleShowMoreListed}
              />,
            ]
          : []),
        ...(rows.folded.length > 0 ? [foldItem] : []),
        ...(isUnfolded
          ? [
              ...foldedPage.shownRows.map(rowItemOf),
              ...(foldedPage.moreCount > 0
                ? [
                    <ShowMoreItem
                      key="show-more-folded"
                      moreCount={foldedPage.moreCount}
                      onShowMore={handleShowMoreFolded}
                    />,
                  ]
                : []),
            ]
          : []),
      ]}
    </ul>
  )
}

export { ResourceTypeRowList }
export type { CombiningFromRows }
