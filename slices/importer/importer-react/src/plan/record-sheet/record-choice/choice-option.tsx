import type { RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Chip } from '@wildflowerhealthio/react-tundraish'
import { Array as Arr, Option } from 'effect'
import { type JSX, type ReactNode, useId } from 'react'

import { SUGGESTED_CHIP } from '../../wording/plan-text.ts'
import styles from './choice-option.module.css'

/**
 * One option of the choice: its radio, named by its label and described by
 * its consequence, with the Suggested chip and the suggestion's reason when
 * the suggestion chose it; under those, what only this option offers
 * (`children`).
 */
const ChoiceOption = ({
  name,
  value,
  label,
  consequence,
  checked,
  disabled = false,
  suggestionReason,
  describingChildDomId,
  onSelect,
  children,
}: {
  /** The radio group's name, which its radios share. */
  readonly name: string
  readonly value: RecordChoice.Type['_tag']
  readonly label: string
  /** What choosing the option does, in a sentence. */
  readonly consequence: string
  readonly checked: boolean
  /** Whether the option cannot be chosen as it stands. */
  readonly disabled?: boolean
  /** Why the suggestion chose this option; `None` when it chose another, or none. */
  readonly suggestionReason: Option.Option<string>
  /** The DOM id of the one of `children` that describes the radio too, after its consequence. */
  readonly describingChildDomId?: string
  readonly onSelect?: () => void
  readonly children?: ReactNode
}): JSX.Element => {
  const labelDomId = useId()
  const suggestedDomId = useId()
  const suggestionDomId = useId()
  const consequenceDomId = useId()
  return (
    <div className={cn(styles['choice-option'], checked && styles['choice-option--chosen'])}>
      <label className={styles['choice-option__choice']}>
        <input
          type="radio"
          className="radio-3"
          name={name}
          value={value}
          checked={checked}
          disabled={disabled}
          aria-labelledby={labelDomId}
          aria-describedby={[
            ...Option.match(suggestionReason, {
              onNone: () => [],
              onSome: () => [suggestedDomId, suggestionDomId],
            }),
            consequenceDomId,
            ...Arr.fromNullable(describingChildDomId),
          ].join(' ')}
          onChange={onSelect}
        />
        <span className={styles['choice-option__text']}>
          <span className={styles['choice-option__heading']}>
            <span id={labelDomId} className={styles['choice-option__label']}>
              {label}
            </span>
            {suggestionReason.pipe(
              Option.map(() => (
                <span key="suggested" id={suggestedDomId}>
                  <Chip>{SUGGESTED_CHIP}</Chip>
                </span>
              )),
              Option.getOrNull
            )}
          </span>
          {suggestionReason.pipe(
            Option.map((reason) => (
              <span key="reason" id={suggestionDomId} className={styles['choice-option__reason']}>
                {reason}
              </span>
            )),
            Option.getOrNull
          )}
          <span id={consequenceDomId} className={styles['choice-option__consequence']}>
            {consequence}
          </span>
        </span>
      </label>
      {children === undefined ? null : (
        <div className={styles['choice-option__more']}>{children}</div>
      )}
    </div>
  )
}

export { ChoiceOption }
