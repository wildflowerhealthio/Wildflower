import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import type * as CombinedByAnswer from './combined-by-answer.ts'
import {
  combinedAboveText,
  combinedText,
  GO_TO_QUESTION_LABEL,
} from './wording/same-person-question-text.ts'
import styles from './combined-by-answer-line.module.css'

/** What {@link CombinedByAnswerLine} says and does. */
interface CombinedByAnswerLineProps {
  readonly combinedByAnswer: CombinedByAnswer.Type
  /** Whether the question's card is above it on the page, which the text then says. */
  readonly isBelowCard: boolean
  /** Go to the card under the given DOM id: the question's. */
  readonly onGoToCard: (domId: string) => void
}

/**
 * In place of a record's choice, for one a same-person question's answer
 * combines: whom it is combined into, and a link to the question's card, the
 * one place to change that.
 */
const CombinedByAnswerLine = ({
  combinedByAnswer,
  isBelowCard,
  onGoToCard,
}: CombinedByAnswerLineProps): JSX.Element => (
  <p className={styles['combined-by-answer-line']}>
    {(isBelowCard ? combinedAboveText : combinedText)(combinedByAnswer.savedAs)}{' '}
    <LinkButton
      onClick={() => {
        onGoToCard(combinedByAnswer.questionCardDomId)
      }}
    >
      {GO_TO_QUESTION_LABEL}
    </LinkButton>
  </p>
)

export { CombinedByAnswerLine }
