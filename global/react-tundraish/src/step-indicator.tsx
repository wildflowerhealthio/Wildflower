import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { ComponentProps, JSX, Ref } from 'react'

import styles from './step-indicator.module.css'

/** One step in a {@link StepIndicator}: the value the caller knows it by, and its label. */
interface StepIndicatorStep<T extends string> {
  readonly value: T
  readonly label: string
}

/**
 * Props for {@link StepIndicator}: its steps, the current one and its name,
 * and any other `<ol>` prop (`id`, `data-*`, `ref`, a `className` added to
 * its own), which go to the list. Its children are its steps, so a caller
 * cannot set them.
 */
interface StepIndicatorProps<T extends string> extends Omit<
  ComponentProps<'ol'>,
  'children' | 'role' | 'aria-label'
> {
  /** Every step, in order; values are unique within the list. */
  readonly steps: readonly StepIndicatorStep<T>[]
  /**
   * The value of the step the reader is on. Typed from `steps` alone, so a
   * value no step has does not compile, as long as `steps` keeps its literal
   * values (inline, or `as const` when held in a variable).
   */
  readonly current: NoInfer<T>
  /** Accessible name announced for the list (e.g. "Steps"). */
  readonly 'aria-label': string
  /**
   * Given the current step's item, which is focusable from script, so a
   * caller can move focus to it when the step changes: a screen reader then
   * announces it, "2 Plan".
   */
  readonly currentStepRef?: Ref<HTMLLIElement>
}

/**
 * Where a reader is in a fixed sequence of steps: an ordered list, each
 * step its number then its label, the current one marked
 * `aria-current="step"` and drawn in the foreground ink at the heavier
 * weight, the rest neutral. It only shows the way through; the steps are
 * not links or buttons, and the screen under it moves the reader on. The
 * current step's item is focusable from script (`tabIndex={-1}`), never by
 * Tab, and is given to `currentStepRef`.
 */
const StepIndicator = <const T extends string>({
  steps,
  current,
  'aria-label': ariaLabel,
  currentStepRef,
  className,
  ...rootProps
}: StepIndicatorProps<T>): JSX.Element => (
  <ol
    {...rootProps}
    className={cn(styles['step-indicator'], className)}
    role="list"
    aria-label={ariaLabel}
  >
    {steps.map((step, index) => {
      const isCurrent = step.value === current
      return (
        <li
          key={step.value}
          ref={isCurrent ? currentStepRef : undefined}
          className={styles['step-indicator__step']}
          aria-current={isCurrent ? 'step' : undefined}
          tabIndex={isCurrent ? -1 : undefined}
        >
          <span className={styles['step-indicator__number']}>{index + 1}</span> {step.label}
        </li>
      )
    })}
  </ol>
)

export { StepIndicator, type StepIndicatorProps, type StepIndicatorStep }
