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

/** One line listed under a write failure's message: its `text`, under a `key` no other line of the list has. */
interface Detail {
  readonly key: string
  readonly text: string
}

/**
 * The title of each record `review` saves as new under one of
 * `literalReferences` ({@link rowTitleOf}), in plan order: the records a
 * write would have replaced a stored record with. Each is keyed by the
 * literal reference its record is saved under, since two records can have
 * one title.
 */
const titlesOfRecordsSavedAsNewUnder = (
  review: Review,
  literalReferences: readonly string[]
): readonly Detail[] =>
  OnePerRecord.inOrder(review.resolution).flatMap((resolved) =>
    PlanResolution.createdOf(resolved).pipe(
      Option.map(literalReferenceOf),
      Option.filter((literalReference) => literalReferences.includes(literalReference)),
      Option.map((literalReference) => ({
        key: literalReference,
        text: rowTitleOf(review.readAt, resolved),
      })),
      Option.toArray
    )
  )

/**
 * What `failure` lists under its message: each distinct refusal when the
 * server refused the write, the title of each record that would have
 * replaced a stored one when it was not sent for that, and nothing
 * otherwise.
 */
const detailsOf = (review: Review, failure: WriteFailure.Type): readonly Detail[] =>
  Match.value(failure).pipe(
    Match.tag('Refused', ({ outcomes }) =>
      refusalMessagesOf(outcomes).map((message) => ({ key: message, text: message }))
    ),
    Match.tag('WouldReplaceStoredRecords', ({ literalReferences }) =>
      titlesOfRecordsSavedAsNewUnder(review, literalReferences)
    ),
    Match.tag('NotSent', 'Unanswered', (): readonly Detail[] => []),
    Match.exhaustive
  )

/**
 * Why the last write did not end in an import, above the write bar: its
 * message, what it lists under it ({@link detailsOf}), and, for a write
 * that would have replaced stored records, Read the server again.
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
            {details.map(({ key, text }) => (
              <li key={key}>{text}</li>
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
