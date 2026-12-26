import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Option } from 'effect'
import type { JSX, ReactNode } from 'react'

import { FieldValue } from '../../field-value.tsx'
import * as FieldValueText from '../../wording/field-value-text.ts'
import { KICKER_SEPARATOR } from '../../wording/plan-text.ts'
import styles from './option-body.module.css'

/** One field an option shows: its value in that option's resource, and whether it is one of that option's differences. */
interface FieldRow {
  readonly field: string
  /** The value as shown; `None` when the resource has no value for it. */
  readonly shown: Option.Option<FieldValueText.ShownValue>
  readonly differs: boolean
}

/**
 * An option's kicker: its parts joined by " · ", each kept whole, so a line
 * breaks only between parts, or between the files a part names; a file's
 * title longer than a line wraps.
 */
const Kicker = ({ parts }: { readonly parts: readonly ReactNode[] }): JSX.Element => (
  <span className={cn('text-label-2', styles['option-body__kicker'])}>
    {parts.map((part, index) => (
      // The parts are fixed for the option, in a fixed order.
      // oxlint-disable-next-line react/no-array-index-key
      <span key={index}>
        {index === 0 ? null : KICKER_SEPARATOR}
        <span className={styles['option-body__kicker-part']}>{part}</span>
      </span>
    ))}
  </span>
)

/** An option's body: its kicker, its title, one row per field the options differ on, and any notes. */
const OptionBody = ({
  kicker,
  title,
  rows,
  notes,
}: {
  readonly kicker: readonly ReactNode[]
  readonly title: string
  readonly rows: readonly FieldRow[]
  readonly notes: ReactNode
}): JSX.Element => (
  <>
    <div className={styles['option-body__option-heading']}>
      <Kicker parts={kicker} />
      <span className={styles['option-body__option-title']}>{title}</span>
    </div>
    {rows.length === 0 ? null : (
      <dl className={styles['option-body__fields']}>
        {rows.map(({ field, shown, differs }) => (
          <div key={field} className={styles['option-body__field']}>
            <dt className={styles['option-body__field-name']}>{field}</dt>
            <dd
              className={cn(
                styles['option-body__field-value'],
                Option.isNone(shown) && styles['option-body__field-value--not-recorded'],
                differs && Option.isSome(shown) && styles['option-body__field-value--differs'],
                FieldValueText.isMonospaced(field) && styles['option-body__field-value--mono']
              )}
            >
              <FieldValue shown={shown} />
            </dd>
          </div>
        ))}
      </dl>
    )}
    {notes}
  </>
)

export { OptionBody }
export type { FieldRow }
