import type { WriteFailure } from '@wildflowerhealthio/importer-core/writing'
import { Notice } from '@wildflowerhealthio/react-tundraish'
import { Match, Option } from 'effect'
import type { JSX } from 'react'

import { refusalMessagesOf, writeFailureMessage } from '../wording/plan-text.ts'
import styles from './write-failure-notice.module.css'

/** What {@link WriteFailureNotice} says. */
interface WriteFailureNoticeProps {
  /** Why the last write did not end in an import. */
  readonly failure: WriteFailure.Type
}

/** Moves focus to `element` as it is attached: a stable callback ref, so it runs once per mount. */
const focusOnMount = (element: HTMLElement | null): void => {
  element?.focus()
}

/**
 * Why the last write did not end in an import, above the write bar: its
 * message, and, when the server refused it, each distinct refusal under it.
 *
 * @remarks
 * It mounts only when a write has just failed and the import is back at the
 * plan, so it takes focus as it mounts, scrolled into view, in place of the
 * step indicator's current step. Focus is how it is announced, so its live
 * region is off (`aria-live="off"` over the alert's own) and it is not said
 * twice.
 */
const WriteFailureNotice = ({ failure }: WriteFailureNoticeProps): JSX.Element => {
  const refusals: Option.Option<readonly string[]> = Match.value(failure).pipe(
    Match.tag('Refused', ({ outcomes }) => Option.some(refusalMessagesOf(outcomes))),
    Match.tag('Unanswered', () => Option.none()),
    Match.exhaustive
  )
  return (
    <Notice
      ref={focusOnMount}
      tabIndex={-1}
      aria-live="off"
      tone="danger"
      details={refusals.pipe(
        Option.map((messages) => (
          <ul key="refusals" className={styles['write-failure-notice__refusals']}>
            {messages.map((refusal) => (
              <li key={refusal}>{refusal}</li>
            ))}
          </ul>
        )),
        Option.getOrUndefined
      )}
    >
      {writeFailureMessage(failure)}
    </Notice>
  )
}

export { WriteFailureNotice }
export type { WriteFailureNoticeProps }
