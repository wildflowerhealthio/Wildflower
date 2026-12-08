import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Checkbox } from '@wildflowerhealthio/react-tundraish'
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
import type * as RecordSheetSections from '../record-sheet-sections.ts'
import styles from './changed-fields.module.css'

/** What {@link ChangedFields} shows and does. */
interface ChangedFieldsProps extends RecordSheetSections.ChangedFieldsSection {
  /** The key of the record whose merge the fields are taken into. */
  readonly recordKey: RecordKey.Type
  /** Whether the write is in flight: no field can be taken until it settles. */
  readonly importInFlight: boolean
}

/**
 * One changed field: its name over its value in the existing record and in
 * the import, with the checkbox that takes it. Once taken, the import's
 * value reads as the one written, and an existing value it overwrites is
 * struck through.
 */
const ChangedField = ({
  changedField: { field, existing, incoming, isMonospaced, isTaken, isOverwritten },
  onToggle,
}: {
  readonly changedField: RecordSheetSections.ChangedField
  readonly onToggle: () => void
}): JSX.Element => {
  const valueClassName = isMonospaced ? styles['changed-fields__value--mono'] : null
  return (
    <li className={styles['changed-fields__field']}>
      <div className={styles['changed-fields__heading']}>
        <span className={styles['changed-fields__name']}>{field}</span>
        <Checkbox
          checked={isTaken}
          label={TAKE_LABEL}
          aria-label={takeFieldLabel(field)}
          onChange={onToggle}
        />
      </div>
      <div className={styles['changed-fields__values']}>
        <span className={styles['changed-fields__side']}>
          <span className={styles['changed-fields__side-label']}>{EXISTING_VALUE_LABEL}</span>
          <span
            className={cn(
              styles['changed-fields__value'],
              valueClassName,
              isOverwritten ? styles['changed-fields__value--overwritten'] : null
            )}
          >
            <FieldValue text={existing} />
          </span>
        </span>
        <span className={styles['changed-fields__side']}>
          <span className={styles['changed-fields__side-label']}>{IMPORTED_VALUE_LABEL}</span>
          <span
            className={cn(
              styles['changed-fields__value'],
              valueClassName,
              isTaken
                ? styles['changed-fields__value--taken']
                : styles['changed-fields__value--left']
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
 * taken (`RecordSheetSections.ChangedFieldsSection`).
 *
 * @remarks
 * Taking a field makes the record's choice the merge with that one field
 * toggled (`toggled`), by the import's `makeChoice` (`useImportActions`).
 */
const ChangedFields = ({
  takenShare,
  fields,
  recordKey,
  importInFlight,
}: ChangedFieldsProps): JSX.Element => {
  const { makeChoice } = useImportActions()
  return (
    <RecordSheetSection heading={CHANGED_FIELDS_HEADING}>
      <p
        className={cn(
          styles['changed-fields__headline'],
          takenShare.share === 'None' ? styles['changed-fields__headline--none'] : null
        )}
      >
        {changedFieldsHeadline(takenShare)}
      </p>
      <fieldset disabled={importInFlight} className={styles['changed-fields']}>
        <ul className={styles['changed-fields__fields']}>
          {fields.map((changedField) => (
            <ChangedField
              key={changedField.field}
              changedField={changedField}
              onToggle={() => {
                makeChoice([recordKey], changedField.toggled)
              }}
            />
          ))}
        </ul>
      </fieldset>
    </RecordSheetSection>
  )
}

export { ChangedFields }
export type { ChangedFieldsProps }
