import { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'
import { Match } from 'effect'
import { type JSX, useId } from 'react'

import { useImportWriting } from '../import-state/use-import-writing.ts'

import { FileSection } from './file-section.tsx'
import { PeopleSection } from './people-section.tsx'
import * as PlanSections from './plan-sections.ts'
import {
  DECIDED_AUTOMATICALLY_HEADING,
  DECIDED_AUTOMATICALLY_KICKER,
  decidedAutomaticallyLine,
} from './plan-text.ts'
import { usePlanSections } from './use-plan-sections.ts'
import styles from './decided-automatically.module.css'

/**
 * The records that need no decision (`PlanSections.sectionsOf`), under a
 * divider, the kicker, the heading and how many there are, when there are
 * any: the people, then one section per file set, with its notes and its
 * format's Settings. Nothing when there is no section. While the write is
 * in flight one `<fieldset disabled>` disables every control in it, the
 * settings among them.
 */
const DecidedAutomatically = (): JSX.Element | null => {
  const sections = usePlanSections()
  const { isImporting } = useImportWriting()
  const headingDomId = useId()
  if (sections.length === 0) return null
  const records = PlanSections.recordCountOf(sections)
  return (
    <section aria-labelledby={headingDomId} className={styles['decided-automatically']}>
      <div className={styles['decided-automatically__heading']}>
        <span className={styles['decided-automatically__kicker']}>
          {DECIDED_AUTOMATICALLY_KICKER}
        </span>
        <h2 id={headingDomId} className={styles['decided-automatically__title']}>
          {DECIDED_AUTOMATICALLY_HEADING}
        </h2>
        {records === 0 ? null : (
          <p className={styles['decided-automatically__line']}>
            {decidedAutomaticallyLine(records)}
          </p>
        )}
      </div>
      <fieldset
        disabled={isImporting}
        aria-labelledby={headingDomId}
        className={styles['decided-automatically__sections']}
      >
        {sections.map((section) =>
          Match.value(section).pipe(
            Match.tag('People', ({ groups }) => <PeopleSection key="people" groups={groups} />),
            Match.tag('FileSet', ({ origin, format, groups, notes, formatFileSets }) => (
              <FileSection
                key={FormatDecode.makeId(origin.format, origin.pickedFiles)}
                origin={origin}
                format={format}
                groups={groups}
                notes={notes}
                formatFileSets={formatFileSets}
              />
            )),
            Match.exhaustive
          )
        )}
      </fieldset>
    </section>
  )
}

export { DecidedAutomatically }
