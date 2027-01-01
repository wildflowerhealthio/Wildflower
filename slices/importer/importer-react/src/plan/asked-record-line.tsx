import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import type * as AskedRecord from './asked-record.ts'
import { GO_TO_QUESTION_LABEL } from './wording/same-person-question-text.ts'
import styles from './asked-record-line.module.css'

/** What {@link AskedRecordLine} says and does. */
interface AskedRecordLineProps {
  readonly askedRecord: AskedRecord.Type
  /** Go to the card under the given DOM id: the question's. */
  readonly onGoToCard: (domId: string) => void
}

/**
 * In place of a record's choice, for one a same-person question asks about:
 * what becomes of it, and a link to the question's card, the one place to
 * change that.
 */
const AskedRecordLine = ({ askedRecord, onGoToCard }: AskedRecordLineProps): JSX.Element => (
  <p className={styles['asked-record-line']}>
    {askedRecord.text}{' '}
    <LinkButton
      onClick={() => {
        onGoToCard(askedRecord.questionCardDomId)
      }}
    >
      {GO_TO_QUESTION_LABEL}
    </LinkButton>
  </p>
)

export { AskedRecordLine }
