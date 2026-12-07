import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Difference, type RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { type PossibleMerge } from '@wildflowerhealthio/importer-core/review'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Checkbox } from '@wildflowerhealthio/react-tundraish'
import { type DateTime, HashSet } from 'effect'
import type { JSX } from 'react'

import * as FieldValueText from './field-value-text.ts'
import { FieldValue } from './field-value.tsx'
import { useImportActions } from './import-actions-context.ts'
import * as MergeDifferences from './merge-differences.ts'
import {
  CHANGED_FIELDS_HEADING,
  changedFieldsHeadline,
  EXISTING_VALUE_LABEL,
  IMPORTED_VALUE_LABEL,
  TAKE_LABEL,
  takeFieldLabel,
} from './plan-text.ts'
import { RecordSheetSection } from './record-sheet-section.tsx'
import styles from './changed-fields.module.css'

/** What {@link ChangedFields} shows and does. */
interface ChangedFieldsProps {
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.DateTime
  /** The incoming record's resource as reviewed (`PlanEntry.reviewedResourceOf`). */
  readonly incoming: FhirResource
  /** The existing record the record's choice merges into, with what merging into it would change: at least one difference. */
  readonly possibleMerge: PossibleMerge
  /** The fields the merge takes. */
  readonly fieldsTaken: HashSet.HashSet<string>
  /** The key of the record whose merge the fields are taken into. */
  readonly recordKey: RecordKey.Type
  /** Whether the write is in flight: no field can be taken until it settles. */
  readonly importInFlight: boolean
}

/**
 * One changed field: its name over its value in the existing record and in
 * the import, with the checkbox that takes it. Once taken, the import's
 * value reads as the one written, and an existing value it overwrites is
 * struck through. Each value is shown as JSON where the two would read
 * alike (`FieldValueText.differenceTextsOf`).
 */
const ChangedField = ({
  now,
  incoming,
  possibleMerge,
  difference,
  isTaken,
  onToggle,
}: {
  readonly now: DateTime.DateTime
  readonly incoming: FhirResource
  readonly possibleMerge: PossibleMerge
  readonly difference: Difference.Type
  readonly isTaken: boolean
  readonly onToggle: () => void
}): JSX.Element => {
  const { field } = difference
  const texts = FieldValueText.differenceTextsOf(
    now,
    field,
    possibleMerge.existingWithContributionsApplied,
    incoming
  )
  const valueClassName = FieldValueText.isMonospaced(field)
    ? styles['changed-fields__value--mono']
    : null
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
              isTaken && Difference.is('Overwrites')(difference)
                ? styles['changed-fields__value--overwritten']
                : null
            )}
          >
            <FieldValue text={texts.existing} />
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
            <FieldValue text={texts.incoming} />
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
 * taken.
 *
 * @remarks
 * Taking a field changes that one field of the merge and keeps the others
 * (`MergeDifferences.mergeTogglingField`), as the record's choice (the
 * import's `makeChoice`, `useImportActions`). Only the fields that differ now
 * are listed and counted (`MergeDifferences.takenShareOf`).
 */
const ChangedFields = ({
  now,
  incoming,
  possibleMerge,
  fieldsTaken,
  recordKey,
  importInFlight,
}: ChangedFieldsProps): JSX.Element => {
  const { makeChoice } = useImportActions()
  const takenShare = MergeDifferences.takenShareOf(possibleMerge.differences, fieldsTaken)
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
          {possibleMerge.differences.map((difference) => (
            <ChangedField
              key={difference.field}
              now={now}
              incoming={incoming}
              possibleMerge={possibleMerge}
              difference={difference}
              isTaken={HashSet.has(fieldsTaken, difference.field)}
              onToggle={() => {
                makeChoice(
                  [recordKey],
                  MergeDifferences.mergeTogglingField(possibleMerge, fieldsTaken, difference.field)
                )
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
