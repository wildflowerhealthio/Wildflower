import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Checkbox } from '@wildflowerhealthio/react-tundraish'
import { Match, Option } from 'effect'
import { type JSX, type RefObject, useEffect, useRef } from 'react'

import { FieldValue } from '../../field-value.tsx'
import { useImportActions } from '../../import-actions-context.ts'
import {
  CHANGED_FIELDS_HEADING,
  changedFieldsHeadline,
  EDIT_DECIDES_LINE,
  EXISTING_VALUE_LABEL,
  IMPORTED_VALUE_LABEL,
  REMOVED_VALUE_LABEL,
  TAKE_LABEL,
  takeFieldLabel,
} from '../../wording/plan-text.ts'
import { RemoveEditButton } from '../record-edit/remove-edit-button.tsx'
import { RecordSheetSection } from '../record-sheet-section.tsx'
import { type ChangedField, type RemovedField, useChangedFields } from './use-changed-fields.ts'
import styles from './changed-fields-section.module.css'

/** What {@link ChangedFieldsSection} shows and does. */
interface ChangedFieldsSectionProps {
  /** The review the record is read off. */
  readonly review: Review
  /** The record the sheet is open for, as `review` resolves it: the record whose merge the fields are taken into. */
  readonly resolved: PlanResolution.ResolvedRecord
  /** Whether the write is in flight: no field can be taken until it settles. */
  readonly writeInFlight: boolean
  /** The sheet's title, focusable from script: where focus goes once an edit is removed when no checkbox is left. */
  readonly titleRef: RefObject<HTMLHeadingElement | null>
}

/**
 * One changed field: its name over its value in the existing record and in
 * the import, with the checkbox that takes it when it can be taken
 * (`onToggle`). Once taken, the import's value reads as the one written,
 * and an existing value it overwrites is struck through.
 */
const ChangedFieldItem = ({
  changedField: { field, existing, incoming, isMonospaced, isTaken, isOverwritten },
  onToggle,
}: {
  readonly changedField: ChangedField
  readonly onToggle: Option.Option<() => void>
}): JSX.Element => {
  const valueClassName = isMonospaced ? styles['changed-fields-section__value--mono'] : null
  return (
    <li className={styles['changed-fields-section__field']}>
      <div className={styles['changed-fields-section__heading']}>
        <span className={styles['changed-fields-section__name']}>{field}</span>
        {onToggle.pipe(
          Option.map((handleToggle) => (
            <Checkbox
              key="take"
              checked={isTaken}
              label={TAKE_LABEL}
              aria-label={takeFieldLabel(field)}
              onChange={handleToggle}
            />
          )),
          Option.getOrNull
        )}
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
 * One field the reviewer's edit removes: its name over the existing
 * record's value, struck through under "Removed", since nothing is written
 * in its place.
 */
const RemovedFieldItem = ({
  removedField: { field, existing, isMonospaced },
}: {
  readonly removedField: RemovedField
}): JSX.Element => (
  <li className={styles['changed-fields-section__field']}>
    <div className={styles['changed-fields-section__heading']}>
      <span className={styles['changed-fields-section__name']}>{field}</span>
    </div>
    <div className={styles['changed-fields-section__values']}>
      <span className={styles['changed-fields-section__side']}>
        <span className={styles['changed-fields-section__side-label']}>{REMOVED_VALUE_LABEL}</span>
        <span
          className={cn(
            styles['changed-fields-section__value'],
            isMonospaced ? styles['changed-fields-section__value--mono'] : null,
            styles['changed-fields-section__value--removed']
          )}
        >
          <FieldValue text={Option.some(existing)} />
        </span>
      </span>
    </div>
  </li>
)

/**
 * The **Changed fields** of a record's sheet: every field the import
 * differs on from the existing record its choice merges into, each with its
 * two values and a checkbox that takes it, under a line saying how many are
 * taken. Nothing unless its choice merges into an existing record that
 * differs on something (`changedFieldsOf`).
 *
 * Once the record is edited, the edit decides its content: no checkbox and
 * no count, but "Your edit decides this record's content." and **Remove
 * edit** (`RemoveEditButton`) over the fields the edit differs on, each
 * read only: those it writes a value for, then those it removes, the
 * existing value struck through. The section shows whenever the edit
 * differs from the existing record on a field, even if it only removes.
 * The fields ticked stay on the choice, so removing the edit shows them as
 * they were. The button is gone once the removal is applied, so focus goes
 * to the first checkbox then, or to the sheet's title when the record no
 * longer differs on any field.
 *
 * @remarks
 * Taking a field makes the record's choice the merge with that one field
 * toggled (`toggled`), by the import's `makeChoice` (`useImportActions`).
 */
const ChangedFieldsSection = ({
  review,
  resolved,
  writeInFlight,
  titleRef,
}: ChangedFieldsSectionProps): JSX.Element | null => {
  const { makeChoice } = useImportActions()
  const fieldsRef = useRef<HTMLFieldSetElement>(null)
  const isFocusOwedRef = useRef(false)
  const changedFields = useChangedFields(review, resolved)
  const recordKey = resolved.entry.record.key
  const isEdited = Option.isSome(resolved.entry.edit)
  useEffect(() => {
    if (!isFocusOwedRef.current || isEdited) return
    isFocusOwedRef.current = false
    const firstCheckbox =
      fieldsRef.current?.querySelector<HTMLInputElement>('input[type="checkbox"]')
    if (firstCheckbox === null || firstCheckbox === undefined) titleRef.current?.focus()
    else firstCheckbox.focus()
  }, [isEdited, titleRef])
  return changedFields.pipe(
    Option.map((shown) => (
      <RecordSheetSection key="changed-fields" heading={CHANGED_FIELDS_HEADING}>
        {Match.value(shown).pipe(
          Match.tagsExhaustive({
            FieldsTaken: ({ takenShare }) => (
              <p
                className={cn(
                  styles['changed-fields-section__headline'],
                  takenShare.share === 'None'
                    ? styles['changed-fields-section__headline--none']
                    : null
                )}
              >
                {changedFieldsHeadline(takenShare)}
              </p>
            ),
            Edit: () => (
              <p className={styles['changed-fields-section__line']}>{EDIT_DECIDES_LINE}</p>
            ),
          })
        )}
        <fieldset
          ref={fieldsRef}
          disabled={writeInFlight}
          className={styles['changed-fields-section']}
        >
          {Match.value(shown).pipe(
            Match.tagsExhaustive({
              FieldsTaken: ({ fields }) => (
                <ul className={styles['changed-fields-section__fields']}>
                  {fields.map((takeableField) => (
                    <ChangedFieldItem
                      key={takeableField.field}
                      changedField={takeableField}
                      onToggle={Option.some(() => {
                        makeChoice([recordKey], takeableField.toggled)
                      })}
                    />
                  ))}
                </ul>
              ),
              Edit: ({ fields }) => (
                <>
                  <RemoveEditButton
                    recordKey={recordKey}
                    onRemoved={() => {
                      isFocusOwedRef.current = true
                    }}
                  />
                  <ul className={styles['changed-fields-section__fields']}>
                    {fields.map((editedField) =>
                      Match.value(editedField).pipe(
                        Match.tag('Written', (changedField) => (
                          <ChangedFieldItem
                            key={changedField.field}
                            changedField={changedField}
                            onToggle={Option.none()}
                          />
                        )),
                        Match.tag('Removed', (removedField) => (
                          <RemovedFieldItem key={removedField.field} removedField={removedField} />
                        )),
                        Match.exhaustive
                      )
                    )}
                  </ul>
                </>
              ),
            })
          )}
        </fieldset>
      </RecordSheetSection>
    )),
    Option.getOrNull
  )
}

export { ChangedFieldsSection }
export type { ChangedFieldsSectionProps }
