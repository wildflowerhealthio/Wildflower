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

/**
 * Why the last write did not end in an import, above the import bar: its
 * message, and, when the server refused it, each distinct refusal under it.
 */
const WriteFailureNotice = ({ failure }: WriteFailureNoticeProps): JSX.Element => {
  const refusals: Option.Option<readonly string[]> = Match.value(failure).pipe(
    Match.tag('Refused', ({ outcomes }) => Option.some(refusalMessagesOf(outcomes))),
    Match.tag('Unanswered', () => Option.none()),
    Match.exhaustive
  )
  return (
    <Notice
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
