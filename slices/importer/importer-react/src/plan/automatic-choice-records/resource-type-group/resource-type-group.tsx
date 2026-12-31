import type { BatchAsRead, ImportPlan } from '@wildflowerhealthio/importer-core/domain'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { type DateTime, Option } from 'effect'
import { type JSX, useRef } from 'react'

import { ExistingPicker } from '../../existing-picker/existing-picker.tsx'
import { useExistingRecordPicking } from '../../existing-picker/use-existing-record-picking.ts'
import { recordGroupHeading, recordGroupLine } from '../../wording/plan-text.ts'
import {
  type CombiningFromRows,
  ResourceTypeRowList,
} from './resource-type-row-list/resource-type-row-list.tsx'
import * as ResourceTypeRows from './resource-type-rows.ts'
import styles from './resource-type-group.module.css'

/** What {@link ResourceTypeGroup} shows and does. */
interface ResourceTypeGroupProps {
  readonly rows: ResourceTypeRows.Type
  /** What sets every record of the group at once, beside its heading: a file set's section gives one, the people's none. */
  readonly menu?: JSX.Element
  /** How a row's record is combined with another; the people's groups give it, a file set's none. */
  readonly combining?: CombiningFromRows
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.Zoned
  /** The batch as read, whose file sets the existing-record picker names a record's file by. */
  readonly batch: Pick<BatchAsRead, 'fileSets'>
  /** The plan under review, which the existing-record picker shows a merge's differences in. */
  readonly plan: ImportPlan.Type
}

/**
 * The rows of one FHIR resource type in a section: its heading, counting
 * every row, its status line and its `menu`, then its rows
 * (`ResourceTypeRowList`), then the existing-record picker while it is open.
 *
 * @remarks
 * The group holds which of its records the existing-record picker is open
 * for (`useExistingRecordPicking`); its heading takes focus when the picker
 * closes and the row that opened it is no longer shown, and when a row's
 * reset or choice takes the row off the page.
 */
const ResourceTypeGroup = ({
  rows,
  menu,
  combining,
  now,
  batch,
  plan,
}: ResourceTypeGroupProps): JSX.Element => {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const { openExistingRecordPicker, existingRecordPicker } = useExistingRecordPicking(
    headingRef,
    now,
    batch,
    plan,
    ResourceTypeRows.entriesOf(rows)
  )
  return (
    <div className={styles['resource-type-group']}>
      <div className={styles['resource-type-group__heading']}>
        <span className={styles['resource-type-group__titles']}>
          <h4
            ref={headingRef}
            tabIndex={-1}
            className={cn('text-label-2', styles['resource-type-group__title'])}
          >
            {recordGroupHeading(rows.resourceType, ResourceTypeRows.recordCountOf(rows))}
          </h4>
          <span className={styles['resource-type-group__line']}>
            {recordGroupLine(rows.counts)}
          </span>
        </span>
        {menu}
      </div>
      <ResourceTypeRowList
        rows={rows}
        openExistingRecordPicker={openExistingRecordPicker}
        combining={combining}
        fallbackFocus={headingRef}
      />
      {existingRecordPicker.pipe(
        Option.map((pickerProps) => <ExistingPicker key="existing-picker" {...pickerProps} />),
        Option.getOrNull
      )}
    </div>
  )
}

export { ResourceTypeGroup }
