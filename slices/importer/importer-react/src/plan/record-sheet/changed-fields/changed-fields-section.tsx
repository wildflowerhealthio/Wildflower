import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Checkbox } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import type { JSX } from 'react'

import { FieldValue } from '../../field-value.tsx'
import { useImportActions } from '../../import-actions-context.ts'
import { RecordSheetSection } from '../../record-sheet-section.tsx'
import {
  CHANGED_FIELDS_HEADING,
  changedFieldsHeadline,
  EXISTING_VALUE_LABEL,
  IMPORTED_VALUE_LABEL,
  TAKE_LABEL,
  takeFieldLabel,
} from '../../wording/plan-text.ts'
import { type ChangedField, useChangedFields } from './use-changed-fields.ts'
import styles from './changed-fields-section.module.css'

/** What {@link ChangedFieldsSection} shows and does. */
interface ChangedFieldsSectionProps {
  /** The review the record is read off. */
  readonly review: Review
  /** The record the sheet is open for, as `review` resolves it: the record whose merge the fields are taken into. */
  readonly resolved: PlanResolution.ResolvedRecord
  /** Whether the write is in flight: no field can be taken until it settles. */
  readonly importInFlight: boolean
}

/**
 * One changed field: its name over its value in the existing record and in
 * the import, with the checkbox that takes it. Once taken, the import's
 * value reads as the one written, and an existing value it overwrites is
 * struck through.
 */
const ChangedFieldItem = ({
  changedField: { field, existing, incoming, isMonospaced, isTaken, isOverwritten },
  onToggle,
}: {
  readonly changedField: ChangedField
  readonly onToggle: () => void
}): JSX.Element => {
  const valueClassName = isMonospaced ? styles['changed-fields-section__value--mono'] : null
  return (
    <li className={styles['changed-fields-section__field']}>
      <div className={styles['changed-fields-section__heading']}>
        <span className={styles['changed-fields-section__name']}>{field}</span>
        <Checkbox
          checked={isTaken}
          label={TAKE_LABEL}
          aria-label={takeFieldLabel(field)}
          onChange={onToggle}
        />
      </div>
      <div className={styles['changed-fields-section__values']}>
        <span className={styles['changed-fields-section__side']}>
          <span className={styles['changed-fields-section__side-label']}>
            {EXISTING_VALUE_LABEL}
          </span>
          <span
            className={cn(
              styles['changed-fields-section__value'],
              valueClassName,
              isOverwritten ? styles['changed-fields-section__value--overwritten'] : null
            )}
          >
            <FieldValue text={existing} />
          </span>
        </span>
        <span className={styles['changed-fields-section__side']}>
          <span className={styles['changed-fields-section__side-label']}>
            {IMPORTED_VALUE_LABEL}
          </span>
          <span
            className={cn(
              styles['changed-fields-section__value'],
              valueClassName,
              isTaken
                ? styles['changed-fields-section__value--taken']
                : styles['changed-fields-section__value--left']
            )}
          >
            <FieldValue text={incoming} />
          </span>
        </span>
      </div>
    </li>
  )
}

/**
 * The **Changed fields** of a record's sheet: every field the import
 * differs on from the existing record its choice merges into, each with its
 * two values and a checkbox that takes it, under a line saying how many are
 * taken. Nothing unless its choice merges into an existing record that
 * differs on something (`changedFieldsOf`).
 *
 * @remarks
 * Taking a field makes the record's choice the merge with that one field
 * toggled (`toggled`), by the import's `makeChoice` (`useImportActions`).
 */
const ChangedFieldsSection = ({
  review,
  resolved,
  importInFlight,
}: ChangedFieldsSectionProps): JSX.Element | null => {
  const { makeChoice } = useImportActions()
  const changedFields = useChangedFields(review, resolved)
  return changedFields.pipe(
    Option.map(({ takenShare, fields }) => (
      <RecordSheetSection key="changed-fields" heading={CHANGED_FIELDS_HEADING}>
        <p
          className={cn(
            styles['changed-fields-section__headline'],
            takenShare.share === 'None' ? styles['changed-fields-section__headline--none'] : null
          )}
        >
          {changedFieldsHeadline(takenShare)}
        </p>
        <fieldset disabled={importInFlight} className={styles['changed-fields-section']}>
          <ul className={styles['changed-fields-section__fields']}>
            {fields.map((changedField) => (
              <ChangedFieldItem
                key={changedField.field}
                changedField={changedField}
                onToggle={() => {
                  makeChoice([resolved.entry.record.key], changedField.toggled)
                }}
              />
            ))}
          </ul>
        </fieldset>
      </RecordSheetSection>
    )),
    Option.getOrNull
  )
}

export { ChangedFieldsSection }
export type { ChangedFieldsSectionProps }
