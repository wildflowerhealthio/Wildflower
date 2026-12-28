import { literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { OnePerRecord } from '@wildflowerhealthio/importer-core/domain'
import { PlanResolution, type Review } from '@wildflowerhealthio/importer-core/review'
import type { WriteFailure } from '@wildflowerhealthio/importer-core/writing'
import { Notice } from '@wildflowerhealthio/react-tundraish'
import { Match, Option } from 'effect'
import type { JSX } from 'react'

import { useImportActions } from '../import-actions-context.ts'
import {
  READ_SERVER_AGAIN_LABEL,
  refusalMessagesOf,
  writeFailureMessage,
} from '../wording/plan-text.ts'
import { rowTitleOf } from '../wording/row-text.ts'
import styles from './write-failure-notice.module.css'

/** What {@link WriteFailureNotice} says. */
interface WriteFailureNoticeProps {
  /** The review the failed write was asked from, whose records the notice names. */
  readonly review: Review
  /** Why the last write did not end in an import. */
  readonly failure: WriteFailure.Type
}

/** Moves focus to `element` as it is attached: a stable callback ref, so it runs once per mount. */
const focusOnMount = (element: HTMLElement | null): void => {
  element?.focus()
}

/**
 * The title of each record `review` saves as new under one of
 * `literalReferences` ({@link rowTitleOf}), in plan order: the records a
 * write would have replaced a stored record with.
 */
const titlesOfRecordsSavedAsNewUnder = (
  review: Review,
  literalReferences: readonly string[]
): readonly string[] =>
  OnePerRecord.inOrder(review.resolution)
    .filter((resolved) =>
      Option.exists(PlanResolution.createdOf(resolved), (created) =>
        literalReferences.includes(literalReferenceOf(created))
      )
    )
    .map((resolved) => rowTitleOf(review.readAt, resolved))

/**
 * What `failure` lists under its message: each distinct refusal when the
 * server refused the write, the title of each record that would have
 * replaced a stored one when it was not sent for that, and nothing
 * otherwise.
 */
const detailsOf = (review: Review, failure: WriteFailure.Type): readonly string[] =>
  Match.value(failure).pipe(
    Match.tag('Refused', ({ outcomes }) => refusalMessagesOf(outcomes)),
    Match.tag('WouldReplaceStoredRecords', ({ literalReferences }) =>
      titlesOfRecordsSavedAsNewUnder(review, literalReferences)
    ),
    Match.tag('NotSent', 'Unanswered', (): readonly string[] => []),
    Match.exhaustive
  )

/**
 * Why the last write did not end in an import, above the write bar: its
 * message, and under it each distinct refusal when the server refused it,
 * or each record that would have replaced a stored one when it was not sent
 * for that, with the action that reads the server again.
 *
 * @remarks
 * It mounts only when a write has just failed and the import is back at the
 * plan, so it takes focus as it mounts, scrolled into view, in place of the
 * step indicator's current step. Focus is how it is announced, so its live
 * region is off (`aria-live="off"` over the alert's own) and it is not said
 * twice.
 */
const WriteFailureNotice = ({ review, failure }: WriteFailureNoticeProps): JSX.Element => {
  const { askToReadAgain } = useImportActions()
  const details = detailsOf(review, failure)
  return (
    <Notice
      ref={focusOnMount}
      tabIndex={-1}
      aria-live="off"
      tone="danger"
      action={
        failure._tag === 'WouldReplaceStoredRecords'
          ? { label: READ_SERVER_AGAIN_LABEL, onClick: askToReadAgain }
          : undefined
      }
      details={
        details.length === 0 ? undefined : (
          <ul className={styles['write-failure-notice__details']}>
            {details.map((detail) => (
              <li key={detail}>{detail}</li>
            ))}
          </ul>
        )
      }
    >
      {writeFailureMessage(failure)}
    </Notice>
  )
}

export { WriteFailureNotice }
