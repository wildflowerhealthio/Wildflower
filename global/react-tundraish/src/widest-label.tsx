import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { ComponentProps, JSX, ReactNode } from 'react'

import styles from './widest-label.module.css'

/** Props for {@link WidestLabel}: any `<span>` prop, with the label shown as its children. */
interface WidestLabelProps extends Omit<ComponentProps<'span'>, 'children'> {
  /** The label shown: "Import". */
  readonly children: ReactNode
  /**
   * Every label the control can show in its place, the shown one among
   * them or not: "Import", a spinner and "Importing…". It is as wide as the
   * widest of them and its children.
   */
  readonly alternates: readonly ReactNode[]
}

/**
 * A control's label held at the width of the widest label it can show, so
 * the control keeps its width as its label changes in place and what sits
 * beside it stays put. The shown label and every alternate share one grid
 * cell; the alternates are invisible and `aria-hidden`, so they hold their
 * width while the control's accessible name is the shown label alone.
 *
 * @remarks
 * It lays out each label as its control lays out its content, taking the
 * control's `justify-content` and `gap`: a tundra button centres a
 * narrower label and spaces a spinner from its words, while a `LinkButton`
 * starts it at its start. Digits are tabular, so a count holds its width
 * while it keeps its number of digits; a caller with a count passes among
 * the alternates the label at 1 and at the most the page can show.
 */
const WidestLabel = ({
  children,
  alternates,
  className,
  ...rest
}: WidestLabelProps): JSX.Element => (
  <span {...rest} className={cn(styles['widest-label'], className)}>
    <span className={styles['widest-label__label']}>{children}</span>
    {alternates.map((alternate, index) => (
      <span
        // oxlint-disable-next-line react/no-array-index-key -- an alternate is where it is in a list that never reorders
        key={index}
        aria-hidden="true"
        className={cn(styles['widest-label__label'], styles['widest-label__label--alternate'])}
      >
        {alternate}
      </span>
    ))}
  </span>
)

export { WidestLabel }
export type { WidestLabelProps }
