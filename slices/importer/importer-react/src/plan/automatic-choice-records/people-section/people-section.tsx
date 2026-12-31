import type { BatchAsRead, ImportPlan } from '@wildflowerhealthio/importer-core/domain'
import type { DateTime } from 'effect'
import { type JSX, useId, useRef } from 'react'

import { CombineRecordsButton } from '../../combine-records-dialog/combine-records-button.tsx'
import { PEOPLE_HEADING, PEOPLE_LINE } from '../../wording/plan-text.ts'
import { ResourceTypeGroup } from '../resource-type-group/resource-type-group.tsx'
import type * as ResourceTypeRows from '../resource-type-group/resource-type-rows.ts'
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

/**
 * The Patients and Practitioners decided automatically, whichever file
 * brought them: the heading, the line saying other records reference them,
 * and one group per type, each with the link that combines imported records
 * of its type when two or more can be combined (`CombineRecordsButton`).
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
        <ResourceTypeGroup
          key={rows.resourceType}
          rows={rows}
          now={now}
          batch={batch}
          plan={plan}
          menu={
            <CombineRecordsButton
              review={{ readAt: now, fileSets: batch.fileSets, plan }}
              resourceType={rows.resourceType}
              fallbackFocus={headingRef}
            />
          }
        />
      ))}
    </section>
  )
}

export { PeopleSection }
