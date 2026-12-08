import type { ImportPlan } from '@wildflowerhealthio/importer-core/domain'
import { Menu } from '@wildflowerhealthio/react-tundraish'
import { type DateTime, Match, Option } from 'effect'
import type { JSX } from 'react'

import { ExistingPicker } from '../../existing-picker/existing-picker.tsx'
import { recordKeyText } from '../../manual-inspection-record-card-ids.ts'
import { AutomaticChoiceRecordRow } from '../automatic-choice-record-row/automatic-choice-record-row.tsx'
import type * as AutomaticChoiceRecordsContent from '../automatic-choice-records-content.ts'
import { useResourceTypeGroup } from './use-resource-type-group.ts'
import styles from './resource-type-group.module.css'

/** What {@link ResourceTypeGroup} shows and does. */
interface ResourceTypeGroupProps {
  readonly group: AutomaticChoiceRecordsContent.Group
  /** Which section it is in: a file set's groups offer to set every record of the group at once. */
  readonly sectionTag: AutomaticChoiceRecordsContent.Section['_tag']
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.DateTime
  /** The plan under review, which the existing-record picker shows a merge's differences in. */
  readonly plan: ImportPlan.Type
}

/**
 * The rows of one FHIR resource type in a section: its heading, counting
 * every row, its status line, and, in a file set's section, a menu that
 * sets every record of the group, folded ones included; then the listed
 * rows, the first `ResourceTypeGroupContent.FIRST_PAGE_SIZE` and more on "Show
 * more", then a line that shows and hides the rows the same as existing
 * ones, folded under it.
 *
 * @remarks
 * How many listed rows are shown and whether the fold is open are this
 * group's own state (`useResourceTypeGroup`), so they survive a choice: the
 * group is keyed by its type within its section. What it shows is read in
 * one place (`ResourceTypeGroupContent.of`). Its rows, "Show more" and the fold line are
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
  const { content, menu, headingRef, openPicker, picking, handleShowMore, handleToggleFold } =
    useResourceTypeGroup(now, plan, sectionTag, group)
  return (
    <div className={styles['resource-type-group']}>
      <div className={styles['resource-type-group__heading']}>
        <span className={styles['resource-type-group__titles']}>
          <h4 ref={headingRef} tabIndex={-1} className={styles['resource-type-group__title']}>
            {content.heading}
          </h4>
          <span className={styles['resource-type-group__line']}>{content.line}</span>
        </span>
        {menu.pipe(
          Option.map(({ label, items }) => <Menu key="menu" label={label} items={items} />),
          Option.getOrNull
        )}
      </div>
      <ul className={styles['resource-type-group__rows']}>
        {content.items.map((item) =>
          Match.value(item).pipe(
            Match.tag('Row', ({ row, reasonLine }) => (
              <li
                key={recordKeyText(row.entry.record.key)}
                className={styles['resource-type-group__item']}
              >
                <AutomaticChoiceRecordRow
                  row={row}
                  reasonLine={reasonLine}
                  openPicker={openPicker}
                />
              </li>
            )),
            Match.tag('ShowMore', ({ label }) => (
              <li key="show-more" className={styles['resource-type-group__item']}>
                <button
                  type="button"
                  className={styles['resource-type-group__more']}
                  onClick={handleShowMore}
                >
                  {label}
                </button>
              </li>
            )),
            Match.tag('Fold', ({ line, action, isExpanded }) => (
              <li key="fold" className={styles['resource-type-group__item']}>
                <button
                  type="button"
                  className={styles['resource-type-group__fold']}
                  aria-expanded={isExpanded}
                  onClick={handleToggleFold}
                >
                  <span className={styles['resource-type-group__fold-line']}>{line}</span>
                  <span className={styles['resource-type-group__fold-action']}>{action}</span>
                </button>
              </li>
            )),
            Match.exhaustive
          )
        )}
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
