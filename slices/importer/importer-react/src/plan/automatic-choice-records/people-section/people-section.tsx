import {
  type BatchAsRead,
  type ImportPlan,
  RecordKeyed,
} from '@wildflowerhealthio/importer-core/domain'
import { combineCandidatesOfType } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, type DateTime, Option } from 'effect'
import { type JSX, type RefObject, useId, useRef } from 'react'

import { CombineRecordsButton } from '../../combine-records-dialog/combine-records-button.tsx'
import { CombineRecordsDialog } from '../../combine-records-dialog/combine-records-dialog.tsx'
import { useImportActions } from '../../import-actions-context.ts'
import { useRecordDialog } from '../../use-record-dialog.ts'
import { PEOPLE_HEADING, PEOPLE_LINE } from '../../wording/plan-text.ts'
import { ResourceTypeGroup } from '../resource-type-group/resource-type-group.tsx'
import * as ResourceTypeRows from '../resource-type-group/resource-type-rows.ts'
import styles from './people-section.module.css'

/** What {@link PeopleSection} shows and does. */
interface PeopleSectionProps {
  /** Its rows by resource type, each shown as a group; empty when no Patient or Practitioner needs no decision. */
  readonly rowsByResourceType: readonly ResourceTypeRows.Type[]
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.Zoned
  /** The batch as read, whose file sets the existing-record picker names a record's file by. */
  readonly batch: Pick<BatchAsRead, 'fileSets'>
  /** The plan under review, which the existing-record picker shows a merge's differences in. */
  readonly plan: ImportPlan.Type
}

/** What {@link PeopleGroup} shows and does. */
interface PeopleGroupProps extends Omit<PeopleSectionProps, 'rowsByResourceType'> {
  readonly rows: ResourceTypeRows.Type
  /** Where focus goes when a combination takes away what opened the dialog: the section's heading. */
  readonly fallbackFocus: RefObject<HTMLElement | null>
}

/**
 * The people of one type decided automatically (`ResourceTypeGroup`), with
 * the two ways into the combine dialog: the link beside its heading, which
 * opens it with nothing ticked (`CombineRecordsButton`), and the last option
 * of a row's select, which opens it with the row's record ticked. A row
 * offers it while its record and at least one other of the type, anywhere
 * in the import, can be combined (importer-core's
 * `combineCandidatesOfType`).
 */
const PeopleGroup = ({ rows, now, batch, plan, fallbackFocus }: PeopleGroupProps): JSX.Element => {
  const { combineIncomingRecords } = useImportActions()
  const { resourceType } = rows
  const review = { readAt: now, fileSets: batch.fileSets, plan }
  const combinable = combineCandidatesOfType(plan, resourceType).filter(({ refusal }) =>
    Option.isNone(refusal)
  )
  const {
    activeRecord: combiningEntry,
    openRecord: openCombineDialog,
    close: closeCombineDialog,
  } = useRecordDialog(fallbackFocus, (key) =>
    Arr.findFirst(ResourceTypeRows.entriesOf(rows), (entry) => RecordKeyed.sameKey(entry, key))
  )
  return (
    <>
      <ResourceTypeGroup
        rows={rows}
        now={now}
        batch={batch}
        plan={plan}
        menu={
          <CombineRecordsButton
            review={review}
            resourceType={resourceType}
            fallbackFocus={fallbackFocus}
          />
        }
        combining={{
          openCombineDialog,
          canBeCombined: (record) =>
            combinable.length >= 2 &&
            combinable.some(({ entry }) => RecordKeyed.sameKey(entry, RecordKeyed.keyOf(record))),
        }}
      />
      {combiningEntry.pipe(
        Option.map((entry) => (
          <CombineRecordsDialog
            key="combine-records-dialog"
            review={review}
            resourceType={resourceType}
            initiallyTickedKeys={[RecordKeyed.keyOf(entry)]}
            combineIncomingRecords={(combination) => {
              void combineIncomingRecords(combination)
            }}
            onClosed={closeCombineDialog}
          />
        )),
        Option.getOrNull
      )}
    </>
  )
}

/**
 * The Patients and Practitioners decided automatically, whichever file
 * brought them: the heading, the line saying other records reference them,
 * and one group per type ({@link PeopleGroup}).
 * Nothing when there are none.
 */
const PeopleSection = ({
  rowsByResourceType,
  now,
  batch,
  plan,
}: PeopleSectionProps): JSX.Element | null => {
  const headingDomId = useId()
  const headingRef = useRef<HTMLHeadingElement>(null)
  if (rowsByResourceType.length === 0) return null
  return (
    <section aria-labelledby={headingDomId} className={styles['people-section']}>
      <div className={styles['people-section__heading']}>
        <h3
          ref={headingRef}
          id={headingDomId}
          tabIndex={-1}
          className={styles['people-section__title']}
        >
          {PEOPLE_HEADING}
        </h3>
        <p className={styles['people-section__line']}>{PEOPLE_LINE}</p>
      </div>
      {rowsByResourceType.map((rows) => (
        <PeopleGroup
          key={rows.resourceType}
          rows={rows}
          now={now}
          batch={batch}
          plan={plan}
          fallbackFocus={headingRef}
        />
      ))}
    </section>
  )
}

export { PeopleSection }
