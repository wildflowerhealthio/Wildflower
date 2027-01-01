import { prefersReducedMotion } from '@wildflowerhealthio/react-kitchen-sink'

/**
 * Scroll the Needs a decision card under `domId` into view, smoothly unless
 * the reader asked for reduced motion, and focus its first radio or
 * checkbox without a second scroll. Nothing when no such card is shown.
 */
const goToCard = (domId: string): void => {
  const card = document.getElementById(domId)
  if (card === null) return
  card.scrollIntoView({
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    block: 'start',
  })
  card
    .querySelector<HTMLInputElement>('input[type="radio"], input[type="checkbox"]')
    ?.focus({ preventScroll: true })
}

export { goToCard }
