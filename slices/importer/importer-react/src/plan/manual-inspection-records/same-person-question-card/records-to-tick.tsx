import {
  IncomingResource,
  type PlanEntry,
  type RecordKey,
  RecordKeyed,
  type SamePersonQuestion,
} from '@wildflowerhealthio/importer-core/domain'
import { Option } from 'effect'
import { type JSX, useId } from 'react'

import { Code } from '../../code.tsx'
import { recordKeyText } from '../../manual-inspection-record-card-ids.ts'
import * as FieldValueText from '../../wording/field-value-text.ts'
import { KICKER_SEPARATOR } from '../../wording/plan-text.ts'
import * as RecordText from '../../wording/record-text.ts'
import { recordFromFileOf, titleInFileOf } from '../../wording/row-text.ts'
import { NO_BIRTH_DATE } from '../../wording/same-person-question-text.ts'
import type { ReviewForNames } from './names-on-card.ts'
import { whyListedOf } from './why-listed.ts'
import styles from './records-to-tick.module.css'

/** What {@link RecordsToTick} lists and does. */
interface RecordsToTickProps {
  readonly review: ReviewForNames
  readonly question: SamePersonQuestion.Type
  /** The entries of the records asked about, in the question's order. */
  readonly entries: readonly PlanEntry.Type[]
  readonly onePerson: readonly RecordKey.Type[]
  /** The DOM id of the card's title, which names the group of checkboxes. */
  readonly labelledBy: string
  readonly onToggle: (key: RecordKey.Type) => void
}

/** The birth date and gender `entry`'s file states, each said of a Patient, and of a Practitioner only when stated. */
const factsOf = ({ readAt }: ReviewForNames, entry: PlanEntry.Type): readonly string[] => {
  const resource = IncomingResource.resourceOf(entry)
  const textOf = (field: string): Option.Option<string> =>
    Option.map(FieldValueText.shownValueOf(readAt, resource, field), ({ text }) => text)
  return [
    ...Option.toArray(
      Option.orElse(textOf('birthDate'), () =>
        Option.liftPredicate(NO_BIRTH_DATE, () => resource.resourceType === 'Patient')
      )
    ),
    ...Option.toArray(textOf('gender')),
  ]
}

/**
 * The records a same-person question asks about, a checkbox each: the name,
 * birth date and gender its file states, whatever became of it since, the
 * file, and the strongest reasons it is or is not one person with the others
 * (`whyListedOf`). A checkbox is named by its record and file and described
 * by the rest.
 */
const RecordsToTick = ({
  review,
  question,
  entries,
  onePerson,
  labelledBy,
  onToggle,
}: RecordsToTickProps): JSX.Element => {
  const detailDomIdPrefix = useId()
  return (
    <div role="group" aria-labelledby={labelledBy} className={styles['records-to-tick']}>
      {entries.map((entry, index) => {
        const key = RecordKeyed.keyOf(entry)
        const detailDomId = `${detailDomIdPrefix}-${index}`
        return (
          <label key={recordKeyText(key)} className={styles['records-to-tick__record']}>
            <input
              type="checkbox"
              className="checkbox-3"
              aria-label={recordFromFileOf(review.readAt, review, entry)}
              aria-describedby={detailDomId}
              checked={onePerson.some((ticked) => RecordKeyed.sameKey(ticked, key))}
              onChange={() => {
                onToggle(key)
              }}
            />
            <span className={styles['records-to-tick__text']}>
              <span className={styles['records-to-tick__title']}>
                {titleInFileOf(review.readAt, entry)}
              </span>
              <span id={detailDomId} className={styles['records-to-tick__detail']}>
                <span>
                  {factsOf(review, entry).map((fact) => `${fact}${KICKER_SEPARATOR}`)}
                  <Code>{RecordText.fileTitleOf(review, entry)}</Code>
                </span>
                {whyListedOf(review, question, entries, entry).map((reason) => (
                  <span key={reason}>{reason}</span>
                ))}
              </span>
            </span>
          </label>
        )
      })}
    </div>
  )
}

export { RecordsToTick }
