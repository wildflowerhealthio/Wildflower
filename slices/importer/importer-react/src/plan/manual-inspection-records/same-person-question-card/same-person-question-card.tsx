// oxlint-disable import/max-dependencies -- the card reads who is asked about, why, the names, the warning and the answer, each a module of its own
import {
  IncomingResource,
  RecordKeyed,
  SamePersonQuestion,
} from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Notice } from '@wildflowerhealthio/react-tundraish'
import { Array as Arr, Option } from 'effect'
import { type JSX, type RefObject, useId, useMemo } from 'react'

import { recordKeyText } from '../../manual-inspection-record-card-ids.ts'
import * as CombinedRecordText from '../../wording/combined-record-text.ts'
import {
  answeredTitle,
  answerText,
  leftUnlinkedText,
  recordsAskedAboutLine,
  samePersonQuestionTitle,
  sharedIdentifierWarning,
  STILL_TO_ANSWER_HEADING,
} from '../../wording/same-person-question-text.ts'
import { type Question, recordsOnCardOf } from '../who-is-asked-about.ts'
import { decidedTogetherOf, whoTheyAreOf } from './answer-summary.ts'
import { AnsweredRecords } from './answered-records.tsx'
import { AskedRecords } from './asked-records.tsx'
import { whomOf } from './names-on-card.ts'
import {
  sharedIdentifierOfTwoTextOf,
  sharedIdentifiersOfTwoPeople,
} from './shared-identifier-warning.ts'
import { whyTickedOf } from './why-listed.ts'
import styles from './same-person-question-card.module.css'

/** What {@link SamePersonQuestionCard} shows and does. */
interface SamePersonQuestionCardProps {
  readonly review: Review
  /** One of the review's plan's questions (`SamePersonQuestion.questionsOf`). */
  readonly question: Question
  /** The card's DOM id, which the write bar scrolls to. */
  readonly domId: string
  /** The card's title, where focus goes when what the card or a record's own card shows is taken away. */
  readonly titleRef: RefObject<HTMLHeadingElement | null>
}

/**
 * One card for all the imported records that may be one person, or one
 * practitioner: "Are these the same person?", and once all are answered what
 * they are (`answeredTitle`); how many they are and whom they may be, or the
 * answer in words, then a warning for each two that
 * share an identifier though they are evidently two people's
 * (`sharedIdentifierWarning`), whatever is ticked and once they are kept
 * separate too. While records wait for an answer it asks about those the
 * plan still asks about (`AskedRecords`, `recordsOnCardOf`), the likely ones
 * ticked, however often it is asked, with those decided elsewhere listed
 * beside them; those answered are listed with where they go and **Change**
 * (`AnsweredRecords`). When an answer leaves some that may still be one,
 * both are here: the answer first, then those left under a heading of their
 * own. Once all are answered, a warning names the records the answer leaves
 * linked to no one (`SamePersonQuestion.referrersLeftUnlinkedOf`): they name
 * their person by an identifier several of the records have, never shown.
 *
 * @remarks
 * Nothing of the card is in the plan before the answer: the ticks are
 * `AskedRecords`' own, made again when the records asked about change, by a
 * key of theirs. The answer is not held anywhere either: it is read off the
 * choices the records have, so a choice made in a record's sheet reads right
 * here. What an answer takes away hands focus to the title, as does a
 * record's own card that the answer takes away, and the line under it is
 * announced as it changes. The edge is the warning colour while
 * records wait.
 */
const SamePersonQuestionCard = ({
  review,
  question,
  domId,
  titleRef,
}: SamePersonQuestionCardProps): JSX.Element => {
  const titleDomId = useId()
  const stillAskedDomId = useId()
  const { askedAbout, listed, answered } = useMemo(
    () => recordsOnCardOf(review, question),
    [review, question]
  )
  const tickedAtFirst = useMemo(() => SamePersonQuestion.tickedAtFirstOf(askedAbout), [askedAbout])
  const sharedIdentifiers = useMemo(
    () => sharedIdentifiersOfTwoPeople(review, question),
    [review, question]
  )
  const resourceType = IncomingResource.resourceTypeOf(question.records[0].entry)
  const isOpen = listed.length > 0
  const leftUnlinked = isOpen
    ? []
    : SamePersonQuestion.referrersLeftUnlinkedOf(review.plan, question)
  const isPartlyAnswered = isOpen && answered.length > 0
  const askedLine = recordsAskedAboutLine({
    count: askedAbout.length,
    resourceType,
    whom: isPartlyAnswered ? Option.none() : whomOf(review, askedAbout, tickedAtFirst),
    whyTicked: whyTickedOf(review, question, { askedAbout, listed }),
    isPartlyAnswered,
  })
  return (
    <section
      id={domId}
      aria-labelledby={titleDomId}
      className={cn(
        styles['same-person-question-card'],
        isOpen && styles['same-person-question-card--open']
      )}
    >
      <div className={styles['same-person-question-card__heading']}>
        <h3
          ref={titleRef}
          id={titleDomId}
          tabIndex={-1}
          className={styles['same-person-question-card__title']}
        >
          {isOpen
            ? samePersonQuestionTitle(resourceType)
            : answeredTitle(resourceType, whoTheyAreOf(review, answered))}
        </h3>
        <p aria-live="polite" className={styles['same-person-question-card__line']}>
          {answered.length === 0 ? askedLine : answerText(decidedTogetherOf(review, answered))}
        </p>
      </div>
      {Arr.isNonEmptyReadonlyArray(sharedIdentifiers) ? (
        <Notice tone="warning">
          {sharedIdentifierWarning({
            pairs: Arr.map(sharedIdentifiers, (pair) => sharedIdentifierOfTwoTextOf(review, pair)),
            isAnswered: !isOpen,
          })}
        </Notice>
      ) : null}
      {Arr.isNonEmptyReadonlyArray(leftUnlinked) ? (
        <Notice
          tone="warning"
          details={
            <ul className={styles['same-person-question-card__unlinked']}>
              {leftUnlinked.map((entry) => (
                <li key={recordKeyText(RecordKeyed.keyOf(entry))}>
                  {CombinedRecordText.recordFromFileOf(review.readAt, review, entry)}
                </li>
              ))}
            </ul>
          }
        >
          {leftUnlinkedText(leftUnlinked.length, resourceType)}
        </Notice>
      ) : null}
      {Arr.isNonEmptyReadonlyArray(answered) ? (
        <AnsweredRecords
          review={review}
          answered={answered}
          labelledBy={titleDomId}
          fallbackFocus={titleRef}
        />
      ) : null}
      {isPartlyAnswered ? (
        <div className={styles['same-person-question-card__heading']}>
          <h4 id={stillAskedDomId} className={styles['same-person-question-card__still-asked']}>
            {STILL_TO_ANSWER_HEADING}
          </h4>
          <p className={styles['same-person-question-card__line']}>{askedLine}</p>
        </div>
      ) : null}
      {isOpen ? (
        <AskedRecords
          key={askedAbout.map(({ entry }) => recordKeyText(RecordKeyed.keyOf(entry))).join('\n')}
          review={review}
          question={question}
          askedAbout={askedAbout}
          listed={listed}
          tickedAtFirst={tickedAtFirst}
          sharedIdentifiers={sharedIdentifiers}
          labelledBy={isPartlyAnswered ? stillAskedDomId : titleDomId}
          fallbackFocus={titleRef}
        />
      ) : null}
    </section>
  )
}

export { SamePersonQuestionCard }
