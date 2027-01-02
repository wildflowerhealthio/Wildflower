import { render, screen, within } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import { StepIndicator, type StepIndicatorStep } from './step-indicator.tsx'

afterEach(() => {
  document.body.innerHTML = ''
})

/** A checkout's steps, as a caller passes them. */
const checkoutSteps: readonly StepIndicatorStep<'basket' | 'delivery' | 'payment'>[] = [
  { value: 'basket', label: 'Basket' },
  { value: 'delivery', label: 'Delivery' },
  { value: 'payment', label: 'Payment' },
]

const findSteps = (): HTMLElement => screen.getByRole('list', { name: 'Steps' })

describe('StepIndicator', () => {
  it('lists every step in order, each its number then its label', () => {
    // Arrange / Act
    render(<StepIndicator aria-label="Steps" steps={checkoutSteps} current="basket" />)

    // Assert
    const steps = findSteps()
    expect(steps.tagName).toBe('OL')
    expect(
      within(steps)
        .getAllByRole('listitem')
        .map((step) => step.textContent)
    ).toEqual(['1 Basket', '2 Delivery', '3 Payment'])
  })

  it('marks the current step, and only it, as the current step', () => {
    // Arrange / Act
    render(<StepIndicator aria-label="Steps" steps={checkoutSteps} current="delivery" />)

    // Assert
    const marks = within(findSteps())
      .getAllByRole('listitem')
      .map((step) => [step.textContent, step.getAttribute('aria-current')])
    expect(marks).toEqual([
      ['1 Basket', null],
      ['2 Delivery', 'step'],
      ['3 Payment', null],
    ])
  })

  it('offers no way to move between steps', () => {
    // Arrange / Act
    render(<StepIndicator aria-label="Steps" steps={checkoutSteps} current="delivery" />)

    // Assert: the steps are there, and none is a link or a button.
    const steps = findSteps()
    expect(within(steps).getAllByRole('listitem')).toHaveLength(3)
    expect(within(steps).queryAllByRole('link')).toEqual([])
    expect(within(steps).queryAllByRole('button')).toEqual([])
  })

  it('gives the current step, focusable from script only, to currentStepRef', () => {
    // Arrange
    const currentStepRef = createRef<HTMLLIElement>()

    // Act
    render(
      <StepIndicator
        aria-label="Steps"
        steps={checkoutSteps}
        current="delivery"
        currentStepRef={currentStepRef}
      />
    )

    // Assert
    expect({
      current: currentStepRef.current?.textContent,
      tabIndexes: within(findSteps())
        .getAllByRole('listitem')
        .map((step) => step.getAttribute('tabindex')),
    }).toEqual({ current: '2 Delivery', tabIndexes: [null, '-1', null] })
  })

  it('passes other list props through, joining a caller’s class to its own', () => {
    // Arrange / Act
    render(
      <StepIndicator
        aria-label="Steps"
        steps={checkoutSteps}
        current="basket"
        id="checkout-steps"
        className="extra-margin"
      />
    )

    // Assert
    const steps = findSteps()
    expect(steps.id).toBe('checkout-steps')
    expect(steps.classList.contains('extra-margin')).toBe(true)
    expect(steps.classList.length).toBe(2)
  })

  it('takes as current only a value one of its steps has', () => {
    // Arrange / Act / Assert: a compile-time check; the render only has to run.
    render(
      // @ts-expect-error `shipping` is not one of the steps' values.
      <StepIndicator aria-label="Steps" steps={checkoutSteps} current="shipping" />
    )
    expect(within(findSteps()).getAllByRole('listitem')).toHaveLength(3)
  })
})
