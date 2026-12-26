/**
 * Go to a record: scroll its card or row into view and focus its choice.
 *
 * @packageDocumentation
 */
import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { prefersReducedMotion } from '@wildflowerhealthio/react-kitchen-sink'

import { recordDomId } from './record-dom-id.ts'

/**
 * Scroll the card or row of the record under `key` into view, smoothly
 * unless the reader asked for reduced motion, and focus its choice without a
 * second scroll: a card's first radio, a row's select. Nothing when the page
 * shows neither.
 */
const goToRecord = (key: RecordKey.Type): void => {
  const cardOrRow = document.getElementById(recordDomId(key))
  cardOrRow?.scrollIntoView({
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    block: 'start',
  })
  cardOrRow
    ?.querySelector<HTMLElement>('input[type="radio"], select')
    ?.focus({ preventScroll: true })
}

export { goToRecord }
