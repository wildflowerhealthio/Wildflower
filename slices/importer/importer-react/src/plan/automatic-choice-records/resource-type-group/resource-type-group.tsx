import { type ImportPlan, RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import { Menu, type MenuItem } from '@wildflowerhealthio/react-tundraish'
import { type DateTime, Option } from 'effect'
import { type JSX, useRef, useState } from 'react'

import { ExistingPicker } from '../../existing-picker/existing-picker.tsx'
import { useExistingRecordPicking } from '../../existing-picker/use-existing-record-picking.ts'
import { useImportActions } from '../../import-actions-context.ts'
import { recordKeyText } from '../../manual-inspection-record-card-ids.ts'
import * as PlanSections from '../../plan-sections.ts'
import {
  createAllLabel,
  DONT_ADD_ANY_LABEL,
  HIDE_LABEL,
  recordGroupHeading,
  recordGroupLine,
  RESET_TO_SUGGESTED_LABEL,
  sameAsExistingLine,
  setEveryLabel,
  SHOW_LABEL,
  showMoreLabel,
} from '../../wording/plan-text.ts'
import { AutomaticChoiceRecordRow } from '../automatic-choice-record-row/automatic-choice-record-row.tsx'
import styles from './resource-type-group.module.css'

/** What {@link ResourceTypeGroup} shows and does. */
interface ResourceTypeGroupProps {
  readonly group: PlanSections.Group
  /** Which section it is in: a file set's groups offer to set every record of the group at once. */
  readonly sectionTag: PlanSections.Section['_tag']
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.DateTime
  /** The plan under review, which the existing-record picker shows a merge's differences in. */
  readonly plan: ImportPlan.Type
}

/**
 * The rows of one FHIR resource type in a section: its heading, counting
 * every row, its status line, and, in a file set's section, a menu that
 * sets every record of the group, folded ones included; then the listed
 * rows, the first {@link PlanSections.FIRST_PAGE_SIZE} and more on "Show
 * more", then a line that shows and hides the rows the same as existing
 * ones, folded under it.
 *
 * @remarks
 * How many listed rows are shown and whether the fold is open are this
 * component's own state, so they survive a choice: the group is keyed by
 * its type within its section. Its rows, "Show more" and the fold line are
 * one keyed list, so a row keeps its element, and its select its focus,
 * when a choice moves it between the folded and the listed rows. A row
 * reads the import's actions and `openRecord` from context, so a row whose
 * props are unchanged is not rendered again with its group. The group holds
 * which of its records the existing-record picker is open for, and shows
 * the picker after its rows (`useExistingRecordPicking`); its heading takes
 * focus when the picker closes and the row that opened it is no longer shown.
 */
const ResourceTypeGroup = ({
  group,
  sectionTag,
  now,
  plan,
}: ResourceTypeGroupProps): JSX.Element => {
  const { makeChoice, resetChoices } = useImportActions()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const { openPicker, picking } = useExistingRecordPicking(
    headingRef,
    now,
    plan,
    PlanSections.entriesOf(group)
  )
  const [shown, setShown] = useState(PlanSections.FIRST_PAGE_SIZE)
  const [isUnfolded, setUnfolded] = useState(false)
  const keys = PlanSections.keysOf(group)
  const heading = recordGroupHeading(group.resourceType, keys.length)
  const page = PlanSections.listedPageOf(group, shown)
  const menuItems: readonly MenuItem[] = [
    {
      id: 'create-all',
      label: createAllLabel(keys.length),
      onSelect: () => {
        makeChoice(keys, RecordChoice.SaveAsNewRecord())
      },
    },
    {
      id: 'reset',
      label: RESET_TO_SUGGESTED_LABEL,
      onSelect: () => {
        resetChoices(keys)
      },
    },
    {
      id: 'dont-add-any',
      label: DONT_ADD_ANY_LABEL,
      destructive: true,
      onSelect: () => {
        makeChoice(keys, RecordChoice.DontAdd())
      },
    },
  ]
  const handleShowMore = (): void => {
    setShown((previous) => previous + PlanSections.PAGE_SIZE)
  }
  const handleToggleFold = (): void => {
    setUnfolded((previous) => !previous)
  }
  const rowItem = (row: PlanSections.Row): JSX.Element => (
    <li key={recordKeyText(row.entry.record.key)} className={styles['resource-type-group__item']}>
      <AutomaticChoiceRecordRow
        row={row}
        reasonLine={PlanSections.reasonLineOf(sectionTag, row)}
        openPicker={openPicker}
      />
    </li>
  )
  const showMoreItem = (
    <li key="show-more" className={styles['resource-type-group__item']}>
      <button
        type="button"
        className={styles['resource-type-group__more']}
        onClick={handleShowMore}
      >
        {showMoreLabel(page.more)}
      </button>
    </li>
  )
  const foldItem = (
    <li key="fold" className={styles['resource-type-group__item']}>
      <button
        type="button"
        className={styles['resource-type-group__fold']}
        aria-expanded={isUnfolded}
        onClick={handleToggleFold}
      >
        <span className={styles['resource-type-group__fold-line']}>
          {sameAsExistingLine(group.folded.length)}
        </span>
        <span className={styles['resource-type-group__fold-action']}>
          {isUnfolded ? HIDE_LABEL : SHOW_LABEL}
        </span>
      </button>
    </li>
  )
  return (
    <div className={styles['resource-type-group']}>
      <div className={styles['resource-type-group__heading']}>
        <span className={styles['resource-type-group__titles']}>
          <h4 ref={headingRef} tabIndex={-1} className={styles['resource-type-group__title']}>
            {heading}
          </h4>
          <span className={styles['resource-type-group__line']}>
            {recordGroupLine(group.counts)}
          </span>
        </span>
        {sectionTag === 'FileSet' ? (
          <Menu label={setEveryLabel(group.resourceType)} items={menuItems} />
        ) : null}
      </div>
      <ul className={styles['resource-type-group__rows']}>
        {[
          ...page.rows.map(rowItem),
          ...(page.more === 0 ? [] : [showMoreItem]),
          ...(group.folded.length === 0 ? [] : [foldItem]),
          ...(isUnfolded ? group.folded.map(rowItem) : []),
        ]}
      </ul>
      {picking.pipe(
        Option.map((pickerProps) => <ExistingPicker key="existing-picker" {...pickerProps} />),
        Option.getOrNull
      )}
    </div>
  )
}

export { ResourceTypeGroup }
export type { ResourceTypeGroupProps }
