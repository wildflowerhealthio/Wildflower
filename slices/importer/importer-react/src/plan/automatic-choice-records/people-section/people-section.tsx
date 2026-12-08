import type { ImportPlan } from '@wildflowerhealthio/importer-core/domain'
import type { DateTime } from 'effect'
import { type JSX, useId } from 'react'

import { PEOPLE_HEADING, PEOPLE_LINE } from '../../wording/plan-text.ts'
import type * as AutomaticChoiceRecordsContent from '../automatic-choice-records-content.ts'
import { ResourceTypeGroup } from '../resource-type-group/resource-type-group.tsx'
import styles from './people-section.module.css'

/** What {@link PeopleSection} shows and does. */
interface PeopleSectionProps {
  readonly groups: readonly AutomaticChoiceRecordsContent.Group[]
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.DateTime
  /** The plan under review, which the existing-record picker shows a merge's differences in. */
  readonly plan: ImportPlan.Type
}

/**
 * The Patients and Practitioners decided automatically, whichever file
 * brought them: the heading, the line saying other records reference them,
 * and one group per type.
 */
const PeopleSection = ({ groups, now, plan }: PeopleSectionProps): JSX.Element => {
  const headingDomId = useId()
  return (
    <section aria-labelledby={headingDomId} className={styles['people-section']}>
      <div className={styles['people-section__heading']}>
        <h3 id={headingDomId} className={styles['people-section__title']}>
          {PEOPLE_HEADING}
        </h3>
        <p className={styles['people-section__line']}>{PEOPLE_LINE}</p>
      </div>
      {groups.map((group) => (
        <ResourceTypeGroup
          key={group.resourceType}
          group={group}
          sectionTag="People"
          now={now}
          plan={plan}
        />
      ))}
    </section>
  )
}

export { PeopleSection }
export type { PeopleSectionProps }
