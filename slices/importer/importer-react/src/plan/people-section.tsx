import type { ImportPlan, RecordKey } from '@wildflowerhealthio/importer-core/domain'
import type { DateTime } from 'effect'
import { type JSX, useId } from 'react'

import type { ImportActions } from '../use-import-machine.ts'
import type * as PlanSections from './plan-sections.ts'
import { PEOPLE_HEADING, PEOPLE_LINE } from './plan-text.ts'
import { RecordGroup } from './record-group.tsx'
import styles from './people-section.module.css'

/** What {@link PeopleSection} shows and does. */
interface PeopleSectionProps {
  readonly groups: readonly PlanSections.Group[]
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.DateTime
  /** The plan under review, which the existing-record picker shows a merge's differences in. */
  readonly plan: ImportPlan.Type
  /** The import's actions. */
  readonly actions: ImportActions
  /** Opens the sheet of the record under a key: the same function on every render. */
  readonly openRecord: (key: RecordKey.Type) => void
}

/**
 * The Patients and Practitioners decided automatically, whichever file
 * brought them: the heading, the line saying other records reference them,
 * and one group per type.
 */
const PeopleSection = ({
  groups,
  now,
  plan,
  actions,
  openRecord,
}: PeopleSectionProps): JSX.Element => {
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
        <RecordGroup
          key={group.resourceType}
          group={group}
          sectionTag="People"
          now={now}
          plan={plan}
          makeChoice={actions.makeChoice}
          resetChoices={actions.resetChoices}
          pickExistingRecord={actions.pickExistingRecord}
          openRecord={openRecord}
        />
      ))}
    </section>
  )
}

export { PeopleSection }
export type { PeopleSectionProps }
